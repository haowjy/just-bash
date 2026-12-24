import { decodeBytesToUtf8 } from "../../encoding.js";
import { rethrowFatalExecutionError } from "../../fatal-execution-error.js";
import { writeFileReplacingSymlink } from "../../fs/safe-write.js";
import { sanitizeErrorMessage } from "../../fs/sanitize-error.js";
import {
  ExecutionAbortedError,
  ExecutionLimitError,
} from "../../interpreter/errors.js";
import type { ExecutionLimits } from "../../limits.js";
import {
  assertDefenseContext,
  awaitWithDefenseContext,
} from "../../security/defense-context.js";
import { SecurityViolationError } from "../../security/defense-in-depth-box.js";
import type {
  ExecResult,
  FeatureCoverageWriter,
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

/** Joins what sed prints, ending an open line only when more follows it. */
class SedOutputText {
  text = "";
  private open = false;

  write(text: string, open = false): void {
    this.text += this.open ? `\n${text}` : text;
    this.open = open;
  }
}

interface ProcessContentOptions {
  /** What r and R read from /dev/stdin */
  stdin?: RuntimeCommandContext["stdin"];
  limits?: Required<ExecutionLimits>;
  filename?: string;
  fs?: RuntimeCommandContext["fs"];
  cwd?: string;
  coverage?: FeatureCoverageWriter;
  requireDefenseContext?: boolean;
}

async function processContent(
  content: string,
  commands: SedCommand[],
  silent: boolean,
  options: ProcessContentOptions = {},
): Promise<{ output: string; exitCode?: number; errorMessage?: string }> {
  const { limits, filename, fs, cwd, stdin, coverage, requireDefenseContext } =
    options;
  assertDefenseContext(requireDefenseContext, "sed", "processing entry");
  const withDefenseContext = <T>(
    phase: string,
    op: () => Promise<T>,
  ): Promise<T> =>
    awaitWithDefenseContext(requireDefenseContext, "sed", phase, op);

  // Extract max output size from limits (respect both maxStringLength and maxOutputSize)
  const maxOutputSize = limits
    ? Math.min(limits.maxStringLength, limits.maxOutputSize)
    : 0;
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
  const output = new SedOutputText();

  // For file I/O: r and R files by path, accumulated w and W writes
  const filesRead = new Map<string, { content: string; pos: number }>();
  const fileWrites = new Map<string, SedOutputText>();
  let totalFileWriteChars = 0;

  // What r or R prints: the whole file, or its next line
  const readCommandFile = async (
    name: string,
    firstLine: boolean,
  ): Promise<string> => {
    if (!fs || !cwd) return "";
    const filePath = fs.resolvePath(cwd, name);
    let file = filesRead.get(filePath);
    if (!file) {
      let fileContent = "";
      try {
        fileContent =
          filePath === "/dev/stdin" && stdin !== undefined
            ? decodeBytesToUtf8(stdin)
            : await withDefenseContext("read command file", () =>
                fs.readFile(filePath),
              );
      } catch (e) {
        rethrowFatalExecutionError(e);
        // File not found - silently ignore (matches GNU sed behavior)
      }
      file = { content: fileContent, pos: 0 };
      filesRead.set(filePath, file);
    }
    if (!firstLine) return file.content;
    const newline = file.content.indexOf("\n", file.pos);
    const end = newline === -1 ? file.content.length : newline + 1;
    const text = file.content.slice(file.pos, end);
    file.pos = end;
    return text;
  };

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
        output: "",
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
      const { text, open } =
        "file" in item
          ? {
              text: await withDefenseContext("read command text", () =>
                readCommandFile(item.file, item.firstLine),
              ),
            }
          : item;
      // An R whose file has run out prints nothing, not even a missing newline
      if ("file" in item && item.firstLine && text === "") continue;
      checkOutputSize(output.text.length + text.length);
      output.write(text, open);
    }
    state.output = [];
    if (!state.restartCycle) state.bufferedOutputChars = 0;

    if (fs && cwd) {
      for (const { filename, text, open } of state.pendingFileWrites) {
        totalFileWriteChars += text.length + 1;
        checkOutputSize(totalFileWriteChars);
        const filePath = fs.resolvePath(cwd, filename);
        let file = fileWrites.get(filePath);
        if (!file) {
          file = new SedOutputText();
          fileWrites.set(filePath, file);
        }
        file.write(open ? text : `${text}\n`, open);
      }
    }
    state.pendingFileWrites = [];
  }

  // Flush all accumulated file writes at end
  if (fs && cwd) {
    for (const [filePath, file] of fileWrites) {
      try {
        await withDefenseContext("flush pending file writes", () =>
          writeFileReplacingSymlink(fs, filePath, file.text),
        );
      } catch (e) {
        rethrowFatalExecutionError(e);
        // Write error - silently ignore for now
      }
    }
  }

  return { output: output.text, exitCode: state.exitCode };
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
        // Split by newlines and add each line as a separate script
        for (const line of scriptContent.split("\n")) {
          const trimmed = line.trim();
          if (trimmed && !trimmed.startsWith("#")) {
            scripts.push(trimmed);
          }
        }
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

    // Handle in-place editing - check this first because -i requires files
    if (inPlace) {
      // -i requires at least one file argument
      if (files.length === 0) {
        return {
          stdout: "",
          stderr: "sed: -i requires at least one file argument\n",
          exitCode: 1,
        };
      }
      for (const file of files) {
        // Skip "-" for in-place editing (can't edit stdin in-place)
        if (file === "-") {
          continue;
        }
        const filePath = ctx.fs.resolvePath(ctx.cwd, file);
        try {
          const fileContent = await withDefenseContext(
            "in-place input read",
            () => ctx.fs.readFile(filePath),
          );
          const result = await withDefenseContext("in-place processing", () =>
            processContent(fileContent, commands, effectiveSilent, {
              limits: ctx.limits,
              filename: file,
              stdin: ctx.stdin,
              fs: ctx.fs,
              cwd: ctx.cwd,
              coverage: ctx.coverage,
              requireDefenseContext: ctx.requireDefenseContext,
            }),
          );
          if (result.errorMessage) {
            return {
              stdout: "",
              stderr: `${result.errorMessage}\n`,
              exitCode: result.exitCode ?? 1,
            };
          }
          await withDefenseContext("in-place output write", () =>
            writeFileReplacingSymlink(ctx.fs, filePath, result.output),
          );
        } catch (e) {
          if (
            e instanceof SecurityViolationError ||
            e instanceof ExecutionAbortedError
          ) {
            throw e;
          }
          if (e instanceof ExecutionLimitError) {
            const message = sanitizeErrorMessage(e.message);
            return {
              stdout: "",
              stderr: `sed: ${message}\n`,
              exitCode: ExecutionLimitError.EXIT_CODE,
            };
          }
          return {
            stdout: "",
            stderr: `sed: ${file}: No such file or directory\n`,
            exitCode: 1,
          };
        }
      }
      return { stdout: "", stderr: "", exitCode: 0 };
    }

    let content = "";

    // Read from files or stdin. sed runs regex over text — decode bytes to
    // UTF-8 so multibyte sequences match as single chars rather than several
    // latin1 bytes.
    if (files.length === 0) {
      content = decodeBytesToUtf8(ctx.stdin);
      try {
        const result = await withDefenseContext("stdin processing", () =>
          processContent(content, commands, effectiveSilent, {
            limits: ctx.limits,
            fs: ctx.fs,
            cwd: ctx.cwd,
            coverage: ctx.coverage,
            requireDefenseContext: ctx.requireDefenseContext,
          }),
        );
        // sed emits text; the pipeline handles encoding.
        return {
          stdout: result.output,
          stderr: result.errorMessage ? `${result.errorMessage}\n` : "",
          exitCode: result.exitCode ?? 0,
        };
      } catch (e) {
        if (
          e instanceof SecurityViolationError ||
          e instanceof ExecutionAbortedError
        ) {
          throw e;
        }
        if (e instanceof ExecutionLimitError) {
          const message = sanitizeErrorMessage(e.message);
          return {
            stdout: "",
            stderr: `sed: ${message}\n`,
            exitCode: ExecutionLimitError.EXIT_CODE,
          };
        }
        throw e;
      }
    }

    // Read all files and process
    // Support "-" as stdin marker
    let stdinConsumed = false;
    for (const file of files) {
      let fileContent: string;
      if (file === "-") {
        // "-" means read from stdin (can only be consumed once)
        if (stdinConsumed) {
          fileContent = "";
        } else {
          fileContent = decodeBytesToUtf8(ctx.stdin);
          stdinConsumed = true;
        }
      } else {
        const filePath = ctx.fs.resolvePath(ctx.cwd, file);
        try {
          fileContent = await withDefenseContext("input file read", () =>
            ctx.fs.readFile(filePath),
          );
        } catch (e) {
          if (
            e instanceof SecurityViolationError ||
            e instanceof ExecutionAbortedError
          ) {
            throw e;
          }
          if (e instanceof ExecutionLimitError) {
            const message = sanitizeErrorMessage(e.message);
            return {
              stdout: "",
              stderr: `sed: ${message}\n`,
              exitCode: ExecutionLimitError.EXIT_CODE,
            };
          }
          return {
            stdout: "",
            stderr: `sed: ${file}: No such file or directory\n`,
            exitCode: 1,
          };
        }
      }
      // When concatenating files, ensure previous content ends with newline
      // (unless this is the first file, previous content is empty, or new content is empty)
      if (
        content.length > 0 &&
        fileContent.length > 0 &&
        !content.endsWith("\n")
      ) {
        content += "\n";
      }
      content += fileContent;
    }

    try {
      const result = await withDefenseContext("final processing", () =>
        processContent(content, commands, effectiveSilent, {
          limits: ctx.limits,
          filename: files.length === 1 ? files[0] : undefined,
          stdin: ctx.stdin,
          fs: ctx.fs,
          cwd: ctx.cwd,
          coverage: ctx.coverage,
          requireDefenseContext: ctx.requireDefenseContext,
        }),
      );
      return {
        stdout: result.output,
        stderr: result.errorMessage ? `${result.errorMessage}\n` : "",
        exitCode: result.exitCode ?? 0,
      };
    } catch (e) {
      if (
        e instanceof SecurityViolationError ||
        e instanceof ExecutionAbortedError
      ) {
        throw e;
      }
      if (e instanceof ExecutionLimitError) {
        const message = sanitizeErrorMessage(e.message);
        return {
          stdout: "",
          stderr: `sed: ${message}\n`,
          exitCode: ExecutionLimitError.EXIT_CODE,
        };
      }
      throw e;
    }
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
