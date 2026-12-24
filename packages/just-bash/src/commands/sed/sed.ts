import { decodeBytesToUtf8 } from "../../encoding.js";
import { rethrowFatalExecutionError } from "../../fatal-execution-error.js";
import { writeFileReplacingSymlink } from "../../fs/safe-write.js";
import { sanitizeErrorMessage } from "../../fs/sanitize-error.js";
import { ExecutionLimitError } from "../../interpreter/errors.js";
import type { ExecutionLimits } from "../../limits.js";
import {
  assertDefenseContext,
  awaitWithDefenseContext,
} from "../../security/defense-context.js";
import type {
  ExecResult,
  RuntimeCommand,
  RuntimeCommandContext,
} from "../../types.js";
import { hasHelpFlag, showHelp, unknownOption } from "../help.js";
import {
  createInitialState,
  DEFAULT_MAX_ITERATIONS,
  endCycle,
  executeCommands,
  readNextLine,
} from "./executor.js";
import { SedFiles, SedOutputText } from "./files.js";
import { parseMultipleScripts } from "./parser.js";
import type { SedCommand, SedExecutionLimits } from "./types.js";

const sedHelp = {
  name: "sed",
  summary: "stream editor for filtering and transforming text",
  usage: "sed [OPTION]... {script} [input-file]...",
  options: [
    "-n, --quiet, --silent  suppress automatic printing of pattern space",
    "-e script              add the script to commands to be executed",
    "-f script-file         read script from file",
    "-i, --in-place         edit files in place",
    "-E, -r, --regexp-extended  use extended regular expressions",
    "    --help             display this help and exit",
  ],
  description: `Commands:
  s/regexp/replacement/[flags]  substitute
  d                             delete pattern space
  p                             print pattern space
  a\\ text                       append text after line
  i\\ text                       insert text before line
  c\\ text                       change (replace) line with text
  h                             copy pattern space to hold space
  H                             append pattern space to hold space
  g                             copy hold space to pattern space
  G                             append hold space to pattern space
  x                             exchange pattern and hold spaces
  n                             read next line into pattern space
  N                             append next line to pattern space
  y/source/dest/                transliterate characters
  =                             print line number
  l                             list pattern space (escape special chars)
  b [label]                     branch to label
  t [label]                     branch on substitution
  T [label]                     branch if no substitution
  :label                        define label
  q                             quit
  Q                             quit without printing

Addresses:
  N                             line number
  $                             last line
  /regexp/                      lines matching regexp
  N,M                           range from line N to M
  first~step                    every step-th line starting at first`,
};

/** The most characters a run may print, or 0 for no limit. */
function maxOutputChars(limits?: Required<ExecutionLimits>): number {
  return limits ? Math.min(limits.maxStringLength, limits.maxOutputSize) : 0;
}

/** Run the script over `content`, printing to `output`. */
async function processContent(
  content: string,
  commands: SedCommand[],
  silent: boolean,
  output: SedOutputText,
  files: SedFiles,
  ctx: RuntimeCommandContext,
  filename?: string,
): Promise<{ quit: boolean; exitCode?: number; errorMessage?: string }> {
  const { limits, coverage } = ctx;
  assertDefenseContext(ctx.requireDefenseContext, "sed", "processing entry");
  const withDefenseContext = <T>(
    phase: string,
    op: () => Promise<T>,
  ): Promise<T> =>
    awaitWithDefenseContext(ctx.requireDefenseContext, "sed", phase, op);

  const maxOutputSize = maxOutputChars(limits);
  const checkOutputSize = (size: number): void => {
    if (maxOutputSize > 0 && size > maxOutputSize) {
      throw new ExecutionLimitError(
        `sed: output size limit exceeded (${maxOutputSize} bytes)`,
        "string_length",
      );
    }
  };

  // Convert to SedExecutionLimits format
  const sedLimits: SedExecutionLimits | undefined = limits
    ? {
        maxIterations: limits.maxSedIterations,
        maxStringLength: maxOutputSize,
      }
    : undefined;

  const state = createInitialState(content, { silent, filename, coverage });

  const maxRestarts = sedLimits?.maxIterations ?? DEFAULT_MAX_ITERATIONS;
  let restarts = 0; // D restarts since a line was last read

  while (!state.quit) {
    if (state.restartCycle) {
      state.restartCycle = false;
    } else if (!readNextLine(state)) {
      break;
    }
    const { lineNumber } = state;

    executeCommands(commands, state, sedLimits);

    if (state.errorMessage) {
      return {
        quit: true,
        exitCode: state.exitCode || 1,
        errorMessage: state.errorMessage,
      };
    }

    restarts =
      state.restartCycle && state.lineNumber === lineNumber ? restarts + 1 : 0;
    if (restarts > maxRestarts) {
      throw new ExecutionLimitError(
        `sed: command execution exceeded maximum iterations (${maxRestarts})`,
        "iterations",
      );
    }

    endCycle(state, sedLimits);

    for (const item of state.output) {
      if ("file" in item) {
        const text = await withDefenseContext("read command text", () =>
          files.readText(item.file, item.firstLine),
        );
        // An R whose file has run out prints nothing, not even a missing newline
        if (item.firstLine && text === "") continue;
        checkOutputSize(output.text.length + text.length);
        output.write(text);
      } else if (item.to !== undefined) {
        files.write(item.to, item.text, item.open);
      } else {
        checkOutputSize(output.text.length + item.text.length);
        output.write(item.text, item.open);
      }
    }
    state.output = [];
    if (!state.restartCycle) state.bufferedOutputChars = 0;
  }

  return { quit: state.quit, exitCode: state.exitCode };
}

export const sedCommand: RuntimeCommand = {
  name: "sed",
  async execute(
    args: string[],
    ctx: RuntimeCommandContext,
  ): Promise<ExecResult> {
    assertDefenseContext(ctx.requireDefenseContext, "sed", "execution entry");
    const withDefenseContext = <T>(
      phase: string,
      op: () => Promise<T>,
    ): Promise<T> =>
      awaitWithDefenseContext(ctx.requireDefenseContext, "sed", phase, op);

    if (hasHelpFlag(args)) {
      return showHelp(sedHelp);
    }

    const scripts: string[] = [];
    const scriptFiles: string[] = [];
    let silent = false;
    let inPlace = false;
    let extendedRegex = false;
    const files: string[] = [];

    // Parse arguments
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === "-n" || arg === "--quiet" || arg === "--silent") {
        silent = true;
      } else if (arg === "-i" || arg === "--in-place") {
        inPlace = true;
      } else if (arg.startsWith("-i")) {
        inPlace = true;
      } else if (arg === "-E" || arg === "-r" || arg === "--regexp-extended") {
        extendedRegex = true;
      } else if (arg === "-e") {
        if (i + 1 < args.length) {
          scripts.push(args[++i]);
        }
      } else if (arg === "-f") {
        if (i + 1 < args.length) {
          scriptFiles.push(args[++i]);
        }
      } else if (arg.startsWith("--")) {
        return unknownOption("sed", arg);
      } else if (arg === "-") {
        // "-" is stdin marker, treat as a file
        files.push(arg);
      } else if (arg.startsWith("-") && arg.length > 1) {
        for (const c of arg.slice(1)) {
          if (
            c !== "n" &&
            c !== "e" &&
            c !== "f" &&
            c !== "i" &&
            c !== "E" &&
            c !== "r"
          ) {
            return unknownOption("sed", `-${c}`);
          }
        }
        if (arg.includes("n")) silent = true;
        if (arg.includes("i")) inPlace = true;
        if (arg.includes("E") || arg.includes("r")) extendedRegex = true;
        if (arg.includes("e") && !arg.includes("n") && !arg.includes("i")) {
          if (i + 1 < args.length) {
            scripts.push(args[++i]);
          }
        }
        if (arg.includes("f") && !arg.includes("e")) {
          if (i + 1 < args.length) {
            scriptFiles.push(args[++i]);
          }
        }
      } else if (
        !arg.startsWith("-") &&
        scripts.length === 0 &&
        scriptFiles.length === 0
      ) {
        scripts.push(arg);
      } else if (!arg.startsWith("-")) {
        files.push(arg);
      }
    }

    // Read scripts from -f files
    for (const scriptFile of scriptFiles) {
      const scriptPath = ctx.fs.resolvePath(ctx.cwd, scriptFile);
      try {
        const scriptContent = await withDefenseContext("script file read", () =>
          ctx.fs.readFile(scriptPath),
        );
        scripts.push(scriptContent.replace(/\n$/, ""));
      } catch (e) {
        rethrowFatalExecutionError(e);
        return {
          stdout: "",
          stderr: `sed: couldn't open file ${scriptFile}: No such file or directory\n`,
          exitCode: 1,
        };
      }
    }

    if (scripts.length === 0) {
      return {
        stdout: "",
        stderr: "sed: no script specified\n",
        exitCode: 1,
      };
    }

    // Parse all scripts
    const { commands, error, silentMode } = parseMultipleScripts(
      scripts,
      extendedRegex,
      ctx.limits,
    );
    if (error) {
      return {
        stdout: "",
        stderr: `sed: ${error}\n`,
        exitCode: 1,
      };
    }

    // Note: empty script (no commands) is valid in sed - just passes through input

    // Enable silent mode from -n flag or #n comment
    const effectiveSilent = !!(silent || silentMode);

    if (inPlace && files.length === 0) {
      return {
        stdout: "",
        stderr: "sed: -i requires at least one file argument\n",
        exitCode: 1,
      };
    }

    const sedFiles = new SedFiles(ctx, maxOutputChars(ctx.limits), commands);
    const { stdout, stderr } = sedFiles;
    let exitCode = 0;
    let stdinConsumed = false;
    const readInput = (file: string): Promise<string | undefined> => {
      if (file === "-") {
        const text = stdinConsumed ? "" : decodeBytesToUtf8(ctx.stdin);
        stdinConsumed = true;
        return Promise.resolve(text);
      }
      const path = ctx.fs.resolvePath(ctx.cwd, file);
      return ctx.fs.readFile(path).catch((e: unknown) => {
        rethrowFatalExecutionError(e);
        stderr.write(`sed: can't read ${file}: No such file or directory\n`);
        exitCode = 2;
        return undefined;
      });
    };

    try {
      if (inPlace) {
        for (const file of files) {
          // Skip "-" for in-place editing (can't edit stdin in-place)
          if (file === "-") continue;
          const content = await withDefenseContext("in-place input read", () =>
            readInput(file),
          );
          if (content === undefined) continue;
          const output = new SedOutputText();
          sedFiles.rewind();
          const result = await withDefenseContext("in-place processing", () =>
            processContent(
              content,
              commands,
              effectiveSilent,
              output,
              sedFiles,
              ctx,
              file,
            ),
          );
          if (result.errorMessage) {
            return {
              stdout: "",
              stderr: `${result.errorMessage}\n`,
              exitCode: result.exitCode ?? 1,
            };
          }
          try {
            await withDefenseContext("in-place output write", () =>
              writeFileReplacingSymlink(
                ctx.fs,
                ctx.fs.resolvePath(ctx.cwd, file),
                output.text,
              ),
            );
          } catch (e) {
            rethrowFatalExecutionError(e);
            stderr.write(`sed: couldn't write ${file}\n`);
            exitCode = 4;
            break;
          }
          if (result.quit) break;
        }
      } else {
        const inputs: string[] = [];
        let total = 0;
        for (const file of files.length > 0 ? files : ["-"]) {
          const text = await withDefenseContext("input file read", () =>
            readInput(file),
          );
          if (!text) continue;
          // The last line of a file without a final newline ends there
          if (total > 0 && !inputs[inputs.length - 1].endsWith("\n")) {
            inputs.push("\n");
          }
          inputs.push(text);
          total += text.length;
        }
        const result = await withDefenseContext("final processing", () =>
          processContent(
            inputs.join(""),
            commands,
            effectiveSilent,
            stdout,
            sedFiles,
            ctx,
            files.length === 1 ? files[0] : undefined,
          ),
        );
        if (result.errorMessage) stderr.write(`${result.errorMessage}\n`);
        exitCode = result.exitCode ?? exitCode;
      }
      await withDefenseContext("flush written files", () => sedFiles.flush());
    } catch (e) {
      // leaf-catch: only an exceeded limit is reported here
      if (!(e instanceof ExecutionLimitError)) throw e;
      return {
        stdout: "",
        stderr: `sed: ${sanitizeErrorMessage(e.message)}\n`,
        exitCode: ExecutionLimitError.EXIT_CODE,
      };
    }
    // sed emits text; the pipeline handles encoding.
    return { stdout: stdout.text, stderr: stderr.text, exitCode };
  },
};

import type { CommandFuzzInfo } from "../fuzz-flags-types.js";

export const flagsForFuzzing: CommandFuzzInfo = {
  name: "sed",
  flags: [
    { flag: "-n", type: "boolean" },
    { flag: "-i", type: "boolean" },
    { flag: "-E", type: "boolean" },
    { flag: "-r", type: "boolean" },
    { flag: "-e", type: "value", valueHint: "string" },
  ],
  stdinType: "text",
  needsArgs: true,
};
