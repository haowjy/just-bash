/**
 * AWK RuntimeCommand - New AST-based Implementation
 *
 * This is the new implementation using proper lexer/parser/interpreter architecture.
 */

import { decodeBytesToUtf8 } from "../../encoding.js";
import { rethrowFatalExecutionError } from "../../fatal-execution-error.js";
import { mapToRecord } from "../../helpers/env.js";
import {
  ExecutionAbortedError,
  ExecutionLimitError,
} from "../../interpreter/errors.js";
import {
  assertDefenseContext,
  awaitWithDefenseContext,
} from "../../security/defense-context.js";
import { SecurityViolationError } from "../../security/defense-in-depth-box.js";
import type {
  ExecResult,
  RuntimeCommand,
  RuntimeCommandContext,
} from "../../types.js";
import { hasHelpFlag, showHelp, unknownOption } from "../help.js";
import { utf8ByteLength } from "../printf/escapes.js";
import type { AwkProgram } from "./ast.js";
import {
  type AwkFileSystem,
  AwkInterpreter,
  createRuntimeContext,
} from "./interpreter/index.js";
import { flushOutputFiles } from "./interpreter/output.js";
import {
  createRecordReader,
  type RecordReader,
  readRecord,
} from "./interpreter/records.js";
import { setVariable } from "./interpreter/variables.js";
import { AwkParser } from "./parser2.js";

const awkHelp = {
  name: "awk",
  summary: "pattern scanning and text processing language",
  usage: "awk [OPTIONS] 'PROGRAM' [FILE...]",
  options: [
    "-F FS      use FS as field separator",
    "-v VAR=VAL assign VAL to variable VAR",
    "    --help display this help and exit",
  ],
};

export const awkCommand2: RuntimeCommand = {
  name: "awk",

  async execute(
    args: string[],
    ctx: RuntimeCommandContext,
  ): Promise<ExecResult> {
    assertDefenseContext(ctx.requireDefenseContext, "awk", "execution entry");
    const withDefenseContext = <T>(
      phase: string,
      op: () => Promise<T>,
    ): Promise<T> =>
      awaitWithDefenseContext(ctx.requireDefenseContext, "awk", phase, op);

    if (hasHelpFlag(args)) {
      return showHelp(awkHelp);
    }

    // -F and -v, in order
    const assignments: Array<[name: string, value: string]> = [];
    let programIdx = 0;

    // Parse options
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === "-F" && i + 1 < args.length) {
        assignments.push(["FS", processEscapes(args[++i])]);
        programIdx = i + 1;
      } else if (arg.startsWith("-F")) {
        assignments.push(["FS", processEscapes(arg.slice(2))]);
        programIdx = i + 1;
      } else if (arg === "-v" && i + 1 < args.length) {
        const assignment = args[++i];
        const eqIdx = assignment.indexOf("=");
        if (eqIdx > 0) {
          assignments.push([
            assignment.slice(0, eqIdx),
            processEscapes(assignment.slice(eqIdx + 1)),
          ]);
        }
        programIdx = i + 1;
      } else if (arg.startsWith("--")) {
        return unknownOption("awk", arg);
      } else if (arg.startsWith("-") && arg.length > 1) {
        const optChar = arg[1];
        if (optChar !== "F" && optChar !== "v") {
          return unknownOption("awk", `-${optChar}`);
        }
        programIdx = i + 1;
      } else if (!arg.startsWith("-")) {
        programIdx = i;
        break;
      }
    }

    if (programIdx >= args.length) {
      return { stdout: "", stderr: "awk: missing program\n", exitCode: 1 };
    }

    const program = args[programIdx];
    const files = args.slice(programIdx + 1);

    // Parse program
    const parser = new AwkParser({
      maxSourceLength: ctx.limits.maxStringLength,
      maxTokens: ctx.limits.maxAwkParserTokens,
      maxDepth: ctx.limits.maxAwkParserDepth,
      maxOperations: ctx.limits.maxAwkParserOperations,
    });
    let ast: AwkProgram;
    try {
      ast = parser.parse(program);
    } catch (e) {
      rethrowFatalExecutionError(e);
      const msg = e instanceof Error ? e.message : String(e);
      return { stdout: "", stderr: `awk: ${msg}\n`, exitCode: 1 };
    }

    const awkFs: AwkFileSystem = {
      readFile: ctx.fs.readFile.bind(ctx.fs),
      writeFile: ctx.fs.writeFile.bind(ctx.fs),
      appendFile: async (path, content) => {
        // A file system may replace a link that is appended to
        let target = path;
        try {
          target = await withDefenseContext("append target", () =>
            ctx.fs.realpath(path),
          );
        } catch (e) {
          rethrowFatalExecutionError(e);
          // No such file yet
        }
        await withDefenseContext("append", () =>
          ctx.fs.appendFile(target, content),
        );
      },
      resolvePath: ctx.fs.resolvePath.bind(ctx.fs),
    };

    // Create runtime context
    const execFn = ctx.exec;
    const runtimeCtx = createRuntimeContext({
      maxIterations: ctx.limits.maxAwkIterations,
      maxOutputSize: Math.min(
        ctx.limits.maxStringLength,
        ctx.limits.maxOutputSize,
      ),
      maxArrayElements: ctx.limits.maxArrayElements,
      fs: awkFs,
      cwd: ctx.cwd,
      // Wrap ctx.exec to match the expected signature for command pipe getline
      exec: execFn
        ? (cmd: string) =>
            withDefenseContext("command pipe exec", () =>
              execFn(cmd, { cwd: ctx.cwd, signal: ctx.signal }),
            )
        : undefined,
      coverage: ctx.coverage,
      requireDefenseContext: ctx.requireDefenseContext,
    });
    for (const [name, value] of assignments) {
      setVariable(runtimeCtx, name, value);
    }

    // Set up ARGC/ARGV
    // ARGV[0] is "awk", ARGV[1..n] are the input files
    runtimeCtx.ARGC = files.length + 1;
    // Use null-prototype to prevent prototype pollution
    runtimeCtx.ARGV = Object.create(null);
    runtimeCtx.ARGV["0"] = "awk";
    for (let i = 0; i < files.length; i++) {
      runtimeCtx.ARGV[String(i + 1)] = files[i];
    }

    // Set up ENVIRON from shell environment (null-prototype prevents prototype pollution)
    runtimeCtx.ENVIRON = mapToRecord(ctx.env);

    // Create interpreter
    const interp = new AwkInterpreter(runtimeCtx);
    interp.execute(ast);

    // Check if there are main rules (non-BEGIN/END patterns)
    const hasMainRules = ast.rules.some(
      (rule) => rule.pattern?.type !== "begin" && rule.pattern?.type !== "end",
    );
    // Check if there are END blocks (need to read files to populate NR)
    const hasEndBlocks = ast.rules.some((rule) => rule.pattern?.type === "end");

    const maxInputBytes = Math.min(
      ctx.limits.maxInputBytes,
      ctx.limits.maxStringLength,
    );
    let aggregateInputBytes = 0;
    const checkInputSize = (bytes: number): void => {
      if (bytes > maxInputBytes - aggregateInputBytes) {
        throw new ExecutionLimitError(
          `aggregate input size limit exceeded (${maxInputBytes} bytes)`,
          "string_length",
        );
      }
    };

    const readInputFile = async (file: string): Promise<string> => {
      // awk parses fields with regex / FS — decode bytes to UTF-8 so
      // non-ASCII data isn't split mid-codepoint.
      if (file === "-") return decodeBytesToUtf8(ctx.stdin);
      await withDefenseContext("output flush before input", () =>
        flushOutputFiles(runtimeCtx),
      );
      try {
        const filePath = ctx.fs.resolvePath(ctx.cwd, file);
        const stat = await withDefenseContext("input file stat", () =>
          ctx.fs.stat(filePath),
        );
        checkInputSize(stat.size);
        return await withDefenseContext("input file read", () =>
          ctx.fs.readFile(filePath),
        );
      } catch (e) {
        rethrowFatalExecutionError(e);
        throw new InputFileError(file);
      }
    };

    // The main input is all files in turn, read by the rules and by getline.
    // An operand like OFS=, is an assignment, made when its turn comes.
    let nextOperand = 0;
    let sawFile = false;
    let reader: RecordReader | undefined;
    const openNextInput = async (): Promise<boolean> => {
      while (nextOperand < files.length) {
        const operand = files[nextOperand++];
        const assignment = /^([A-Za-z_]\w*)=([\s\S]*)$/.exec(operand);
        if (!assignment) {
          await withDefenseContext("input file opening", () =>
            openInput(operand, operand),
          );
          return true;
        }
        setVariable(runtimeCtx, assignment[1], processEscapes(assignment[2]));
      }
      if (sawFile) return false;
      await withDefenseContext("standard input opening", () =>
        openInput("-", ""),
      );
      return true;
    };
    const openInput = async (file: string, name: string): Promise<void> => {
      sawFile = true;
      const content = await withDefenseContext("input reading", () =>
        readInputFile(file),
      );
      const bytes = utf8ByteLength(content);
      checkInputSize(bytes);
      aggregateInputBytes += bytes;
      runtimeCtx.FILENAME = name;
      runtimeCtx.FNR = 0;
      reader = createRecordReader(content);
    };
    const nextMainRecord = async (): Promise<string | undefined> => {
      while (true) {
        const record = reader && readRecord(runtimeCtx, reader);
        if (record !== undefined) return record;
        reader = undefined;
        const opened = await withDefenseContext("next input opening", () =>
          openNextInput(),
        );
        if (!opened) return undefined;
      }
    };
    runtimeCtx.nextMainRecord = nextMainRecord;

    // awk emits text; the pipeline handles encoding.
    const finish = async (): Promise<ExecResult> => {
      await withDefenseContext("final output flush", () =>
        flushOutputFiles(runtimeCtx),
      );
      return {
        stdout: interp.getOutput(),
        stderr: runtimeCtx.errorOutput,
        exitCode: interp.getExitCode(),
      };
    };

    // Execute BEGIN blocks
    try {
      await withDefenseContext("BEGIN execution", () => interp.executeBegin());
      if (runtimeCtx.shouldExit) {
        // exit in BEGIN still runs END blocks (AWK semantics)
        await withDefenseContext("END execution after BEGIN exit", () =>
          interp.executeEnd(),
        );
        return await withDefenseContext("finish", () => finish());
      }

      // Only skip file reading if there are no main rules AND no END blocks
      // END blocks need NR to be populated from reading files
      if (!hasMainRules && !hasEndBlocks) {
        // Just run END blocks (none), no input processing needed
        return await withDefenseContext("finish", () => finish());
      }

      while (!runtimeCtx.shouldExit) {
        const record = await withDefenseContext("input reading", () =>
          nextMainRecord(),
        );
        if (record === undefined) break;
        await withDefenseContext("line execution", () =>
          interp.executeLine(record),
        );
        if (runtimeCtx.shouldNextFile) {
          runtimeCtx.shouldNextFile = false;
          reader = undefined;
        }
      }

      // Execute END blocks (always run, even after exit - AWK semantics)
      await withDefenseContext("END execution", () => interp.executeEnd());

      return await withDefenseContext("finish", () => finish());
    } catch (e) {
      if (
        e instanceof SecurityViolationError ||
        e instanceof ExecutionAbortedError
      ) {
        throw e;
      }
      if (e instanceof InputFileError) {
        return {
          stdout: "",
          stderr: `${runtimeCtx.errorOutput}awk: ${e.file}: No such file or directory\n`,
          exitCode: 1,
        };
      }
      // Handle errors during execution. What was printed before them stays.
      try {
        await withDefenseContext("output flush after an error", () =>
          flushOutputFiles(runtimeCtx),
        );
      } catch (flushError) {
        rethrowFatalExecutionError(flushError);
      }
      const msg = e instanceof Error ? e.message : String(e);
      const exitCode =
        e instanceof ExecutionLimitError ? ExecutionLimitError.EXIT_CODE : 2;
      return {
        stdout: interp.getOutput(),
        stderr: `${runtimeCtx.errorOutput}awk: ${msg}\n`,
        exitCode,
      };
    }
  },
};

class InputFileError extends Error {
  constructor(readonly file: string) {
    super("input file cannot be read");
  }
}

function processEscapes(str: string): string {
  return str
    .replace(/\\t/g, "\t")
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\b/g, "\b")
    .replace(/\\f/g, "\f")
    .replace(/\\a/g, "\x07") // bell
    .replace(/\\v/g, "\v")
    .replace(/\\\\/g, "\\");
}

import type { CommandFuzzInfo } from "../fuzz-flags-types.js";

export const flagsForFuzzing: CommandFuzzInfo = {
  name: "awk",
  flags: [
    { flag: "-F", type: "value", valueHint: "delimiter" },
    { flag: "-v", type: "value", valueHint: "string" },
  ],
  stdinType: "text",
  needsArgs: true,
};
