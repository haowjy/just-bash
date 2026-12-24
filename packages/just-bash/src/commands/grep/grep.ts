import { decodeBytesToUtf8 } from "../../encoding.js";
import { rethrowFatalExecutionError } from "../../fatal-execution-error.js";
import { ExecutionLimitError } from "../../interpreter/errors.js";
import type { UserRegex } from "../../regex/index.js";
import type {
  ExecResult,
  RuntimeCommand,
  RuntimeCommandContext,
} from "../../types.js";
import { matchGlob } from "../../utils/glob.js";
import { showHelp } from "../help.js";
import {
  buildRegex,
  type RegexMode,
  type SearchResult,
  searchContent,
} from "../search-engine/index.js";
import { type GrepOptions, parseGrepOptions } from "./options.js";

interface FileEntry {
  path: string;
  /** Unset when it is not known: the file may be a directory or be missing */
  isFile?: boolean;
  /** True for the `-` operand, which names standard input instead of a file. */
  isStdin?: boolean;
  /**
   * True when an earlier `-` already drained stdin. stdin is a stream, so the
   * second `-` of `grep pat - -` reads EOF and contributes nothing.
   */
  stdinAtEof?: boolean;
}

interface GrepTraversalBudget {
  operations: number;
  results: number;
  maxOperations: number;
  maxResults: number;
}

function getMatcherWorkLimit(ctx: RuntimeCommandContext): number {
  const loopLimit = ctx.limits.maxLoopIterations;
  const arrayLimit = ctx.limits.maxArrayElements;
  return Math.max(loopLimit, Math.min(arrayLimit, loopLimit * 10));
}

function useTraversalOperation(budget: GrepTraversalBudget): void {
  if (++budget.operations > budget.maxOperations) {
    throw new ExecutionLimitError(
      `grep: glob operation limit exceeded (${budget.maxOperations})`,
      "glob_operations",
    );
  }
}

function addTraversalResult(budget: GrepTraversalBudget): void {
  if (budget.results >= budget.maxResults) {
    throw new ExecutionLimitError(
      `grep: array element limit exceeded (${budget.maxResults})`,
      "array_elements",
    );
  }
  budget.results++;
}

/**
 * A regex that can never match anything, used when the pattern list is empty
 * (e.g. `grep -f /dev/null`). `[^\s\S]` is the empty character class: no
 * codepoint is both non-whitespace and non-non-whitespace. Wrapping it for
 * -w (`\b(?:...)\b`) or -x (`^(?:...)$`) keeps it unmatchable.
 */
const NEVER_MATCHES = "[^\\s\\S]";

/**
 * Split a `-e`/positional PATTERNS operand into individual patterns.
 *
 * GNU grep documents PATTERNS as "one or more patterns separated by newline
 * characters", so a trailing newline yields a trailing empty pattern (which
 * matches every line). Verified against GNU grep 3.12:
 *   grep -e $'cherry\n' FILE   # prints every line
 */
function splitPatternOperand(value: string): string[] {
  return value.split("\n");
}

/**
 * Split the contents of a `-f FILE` pattern file into individual patterns.
 *
 * Unlike `-e`, the final newline of a pattern file is a terminator rather than
 * a separator, so it does not produce a trailing empty pattern. An empty file
 * contributes no patterns at all. Interior empty lines are kept: an empty
 * pattern matches every line. Verified against GNU grep 3.12.
 */
function splitPatternFile(content: string): string[] {
  if (content === "") return [];
  const lines = content.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/**
 * OR-combine several patterns into one regex source.
 *
 * A single pattern is returned untouched so the common case keeps its original
 * mode (and the literal pre-filter fast path). Multiple fixed strings are
 * escaped and lifted into an extended regex, since POSIX BRE/ERE have no way to
 * express "any of these literals" without escaping first.
 */
function combinePatterns(
  patterns: string[],
  mode: RegexMode,
): { pattern: string; mode: RegexMode } {
  if (patterns.length === 1) {
    return { pattern: patterns[0], mode };
  }
  if (mode === "fixed") {
    return {
      pattern: patterns
        .map((p) => `(?:${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`)
        .join("|"),
      mode: "extended",
    };
  }
  if (mode === "basic") {
    // BRE spells alternation `\|`; escapeRegexForBasicGrep turns it into `|`.
    return { pattern: patterns.join("\\|"), mode };
  }
  return { pattern: patterns.map((p) => `(?:${p})`).join("|"), mode };
}

const grepHelp = {
  name: "grep",
  summary: "print lines that match patterns",
  usage: "grep [OPTION]... PATTERN [FILE]...",
  description: [
    "Search for PATTERN in each FILE.",
    "With no FILE, or when FILE is -, read standard input.",
  ],
  options: [
    "-E, --extended-regexp    PATTERN is an extended regular expression",
    "-P, --perl-regexp        PATTERN is a Perl regular expression",
    "-F, --fixed-strings      PATTERN is a set of newline-separated strings",
    "-i, --ignore-case        ignore case distinctions",
    "-v, --invert-match       select non-matching lines",
    "-w, --word-regexp        match only whole words",
    "-x, --line-regexp        match only whole lines",
    "-c, --count              print only a count of matching lines",
    "-l, --files-with-matches print only names of files with matches",
    "-L, --files-without-match print names of files with no matches",
    "-Z, --null               end the names of -l and -L with a NUL",
    "-m NUM, --max-count=NUM  stop after NUM matches",
    "-n, --line-number        print line number with output lines",
    "-H, --with-filename      print the file name prefix on output",
    "-h, --no-filename        suppress the file name prefix on output",
    "-s, --no-messages        suppress error messages about files",
    "-o, --only-matching      show only nonempty parts of lines that match",
    "-q, --quiet, --silent    suppress all normal output",
    "-r, -R, --recursive      search directories recursively",
    "-A NUM                   print NUM lines of trailing context",
    "-B NUM                   print NUM lines of leading context",
    "-C NUM, -NUM             print NUM lines of context",
    "-e PATTERN               use PATTERN for matching",
    "-f FILE, --file=FILE     obtain patterns from FILE, one per line",
    "    --include=GLOB       search only files matching GLOB",
    "    --exclude=GLOB       skip files matching GLOB",
    "    --exclude-dir=DIR    skip directories matching DIR",
    "    --help               display this help and exit",
  ],
};

export const grepCommand: RuntimeCommand = {
  name: "grep",

  async execute(
    args: string[],
    ctx: RuntimeCommandContext,
  ): Promise<ExecResult> {
    const parsed = parseGrepOptions(args);
    if (parsed === "help") return showHelp(grepHelp);
    if ("error" in parsed) return parsed.error;
    const { options } = parsed;
    const {
      mode: regexMode,
      patternFiles,
      operands,
      invertMatch,
      countOnly,
      filesWithMatches,
      filesWithoutMatch,
      quiet,
      noMessages,
      label,
      maxCount,
      beforeContext,
      afterContext,
      groupSeparator,
    } = options;
    const recursive = options.directories === "recurse";

    // A pattern operand can hold several newline-separated patterns, so expand
    // every collected operand once before the -f files are appended.
    const patterns = options.patterns.flatMap(splitPatternOperand);

    // Collect patterns: -e/positional first, then each -f file in order.
    // All of them OR-combine, exactly like GNU grep.
    /** True once `-f -` has drained stdin, so it can't also be searched. */
    let stdinUsedForPatterns = false;
    for (const patternFile of patternFiles) {
      let content: string;
      if (patternFile === "") {
        // `-f ""` / `--file=` never names a file; GNU reports the empty name
        // rather than resolving it relative to the working directory.
        return {
          stdout: "",
          stderr: "grep: : No such file or directory\n",
          exitCode: 2,
        };
      }
      if (patternFile === "-") {
        // stdin is a stream: the first `-f -` drains it, any later one reads
        // EOF and contributes nothing.
        content = stdinUsedForPatterns ? "" : decodeBytesToUtf8(ctx.stdin);
        stdinUsedForPatterns = true;
      } else {
        try {
          const path = ctx.fs.resolvePath(ctx.cwd, patternFile);
          const stat = await ctx.fs.stat(path);
          if (stat.isDirectory) {
            return {
              stdout: "",
              stderr: `grep: ${patternFile}: Is a directory\n`,
              exitCode: 2,
            };
          }
          content = await ctx.fs.readFile(path);
        } catch (error) {
          rethrowFatalExecutionError(error);
          return {
            stdout: "",
            stderr: `grep: ${patternFile}: No such file or directory\n`,
            exitCode: 2,
          };
        }
      }
      const filePatterns = splitPatternFile(content);
      if (patterns.length + filePatterns.length > ctx.limits.maxArrayElements) {
        throw new ExecutionLimitError(
          `grep: array element limit exceeded (${ctx.limits.maxArrayElements})`,
          "array_elements",
        );
      }
      patterns.push(...filePatterns);
    }

    // An empty pattern list (e.g. `grep -f /dev/null`) selects no lines at all.
    // GNU grep short-circuits: no output, no per-file counts, no "no such file"
    // diagnostics, exit 1. With -v every line is selected instead, and -L still
    // has to visit the files, so both keep the normal path with a regex that
    // can never match.
    if (patterns.length === 0 && !invertMatch && !filesWithoutMatch) {
      return { stdout: "", stderr: "", exitCode: 1 };
    }
    if (maxCount === 0) return { stdout: "", stderr: "", exitCode: 1 };

    // GNU's PCRE backend cannot express an alternation of independent
    // patterns, so it refuses more than one under -P. Duplicates are folded
    // first, matching GNU: `-P -e apple -e apple` is accepted.
    if (regexMode === "perl" && new Set(patterns).size > 1) {
      return {
        stdout: "",
        stderr: "grep: the -P option only supports a single pattern\n",
        exitCode: 2,
      };
    }

    // Alternatives are concatenated textually, so a malformed pattern could
    // otherwise swallow the separator and silently absorb its neighbour
    // (`a\` + `banana` becoming the literal `a|banana`). Compile each pattern
    // on its own first so a syntax error is reported instead. Fixed strings
    // are escaped before joining and can never be malformed.
    if (patterns.length > 1 && regexMode !== "fixed") {
      for (const p of patterns) {
        try {
          buildRegex(p, { mode: regexMode });
        } catch (error) {
          rethrowFatalExecutionError(error);
          return {
            stdout: "",
            stderr: `grep: invalid regular expression: ${p}\n`,
            exitCode: 2,
          };
        }
      }
    }

    const combined =
      patterns.length === 0
        ? { pattern: NEVER_MATCHES, mode: "extended" as RegexMode }
        : combinePatterns(patterns, regexMode);

    let regex: UserRegex;
    let kResetGroup: number | undefined;
    let preFilter: import("../search-engine/regex.js").PreFilter | undefined;
    try {
      const regexResult = buildRegex(combined.pattern, {
        mode: combined.mode,
        ignoreCase: options.ignoreCase,
        wholeWord: options.wholeWord,
        lineRegexp: options.lineRegexp,
      });
      regex = regexResult.regex;
      kResetGroup = regexResult.kResetGroup;
      preFilter = regexResult.preFilter;
    } catch (error) {
      rethrowFatalExecutionError(error);
      return {
        stdout: "",
        stderr: `grep: invalid regular expression: ${patterns.join("\n")}\n`,
        exitCode: 2,
      };
    }

    const search = (content: string, filename: string): SearchResult =>
      searchContent(content, regex, {
        invertMatch,
        showLineNumbers: options.showLineNumbers,
        countOnly,
        filename,
        // -c counts lines, also with -o
        onlyMatching: options.onlyMatching && !countOnly,
        gnuOnlyMatching: true,
        beforeContext,
        afterContext,
        contextSeparator: groupSeparator,
        maxCount,
        matchBeyondMaxCount: false,
        kResetGroup,
        preFilter,
        maxWork: getMatcherWorkLimit(ctx),
        maxMatches: ctx.limits.maxArrayElements,
        signal: ctx.signal,
      });

    const filesToSearch: FileEntry[] = [];
    const budget: GrepTraversalBudget = {
      operations: 0,
      results: 0,
      maxOperations: ctx.limits.maxGlobOperations,
      maxResults: ctx.limits.maxArrayElements,
    };
    const roots = operands.length > 0 ? operands : [recursive ? "" : "-"];
    // stdin is a stream, so only the first reader sees its contents
    let stdinConsumed = stdinUsedForPatterns;
    let searchesDirectory = false;
    for (const root of roots) {
      if (root === "-") {
        // `-` names standard input. Recursion, --include and --exclude filter
        // on a file name, and stdin has none.
        addTraversalResult(budget);
        filesToSearch.push({
          path: label,
          isFile: true,
          isStdin: true,
          stdinAtEof: stdinConsumed,
        });
        stdinConsumed = true;
      } else if (recursive) {
        const entry = await collectFiles(
          { path: root },
          ctx,
          options,
          budget,
          filesToSearch,
        );
        if (entry === "directory") searchesDirectory = true;
      } else if (isSelected(root, options)) {
        addTraversalResult(budget);
        filesToSearch.push({ path: root });
      }
    }

    const showFilename =
      options.showFilename ?? (roots.length > 1 || searchesDirectory);
    const nameEnd = options.nullAfterName ? "\0" : "\n";
    const separatesFiles =
      (beforeContext > 0 || afterContext > 0) &&
      !countOnly &&
      groupSeparator !== null;

    let stdout = "";
    let stderr = "";
    let anyMatch = false;
    let anyError = false;

    // Process files in parallel batches for better performance
    const BATCH_SIZE = 50;
    for (let i = 0; i < filesToSearch.length; i += BATCH_SIZE) {
      const batch = filesToSearch.slice(i, i + BATCH_SIZE);

      // Process batch in parallel
      const results = await Promise.all(
        batch.map(async (fileEntry) => {
          const file = fileEntry.path;
          try {
            let content: string;
            if (fileEntry.isStdin) {
              // grep runs regex over text — decode bytes to UTF-8 so multibyte
              // codepoints match `.` / character classes correctly. A `-` that
              // arrives after stdin was already drained reads EOF.
              content =
                fileEntry.stdinAtEof || ctx.stdin === undefined
                  ? ""
                  : decodeBytesToUtf8(ctx.stdin);
            } else {
              const filePath = ctx.fs.resolvePath(ctx.cwd, file);
              if (!fileEntry.isFile) {
                const stat = await ctx.fs.stat(filePath);
                if (stat.isDirectory) {
                  if (options.directories === "skip") return null;
                  return { error: `grep: ${file}: Is a directory\n` };
                }
              }
              content = await ctx.fs.readFile(filePath);
            }

            // File-level preFilter: skip searchContent entirely when no needle exists in file.
            // Avoids content.split("\n") and all per-line work for the common zero-match case.
            if (preFilter && !invertMatch) {
              const haystack = preFilter.ignoreCase
                ? content.toLowerCase()
                : content;
              if (!preFilter.needles.some((n) => haystack.includes(n))) {
                const count = showFilename ? `${file}:0\n` : "0\n";
                return {
                  file,
                  output: countOnly ? count : "",
                  matched: false,
                };
              }
            }

            const { output, matched } = search(
              content,
              showFilename ? file : "",
            );
            return { file, output, matched };
          } catch (error) {
            rethrowFatalExecutionError(error);
            return { error: `grep: ${file}: No such file or directory\n` };
          }
        }),
      );

      // Process results from batch
      for (const result of results) {
        if (result === null) continue;
        if (result.error !== undefined) {
          if (!noMessages) stderr += result.error;
          anyError = true;
          continue;
        }

        const { file, output, matched } = result;
        if (matched) {
          anyMatch = true;
          // The first match decides, also after an error
          if (quiet) return { stdout: "", stderr, exitCode: 0 };
        }
        if (filesWithMatches || filesWithoutMatch) {
          if (matched ? filesWithMatches : filesWithoutMatch) {
            stdout += file + nameEnd;
          }
        } else {
          if (separatesFiles && stdout !== "" && output !== "") {
            stdout += `${groupSeparator}\n`;
          }
          stdout += output;
        }
      }
    }

    // Exit codes: 0 = a line was selected, 1 = no line was selected, 2 = error.
    //
    // -L deliberately does NOT get its own rule. GNU grep's status reports
    // whether a line was *selected*, never whether a filename was *printed*, so
    // `grep -L` exits 0 when every file matched (and it printed nothing) and 1
    // when no file matched (and it listed them all). Verified against GNU grep
    // 3.12 and BSD grep 2.6.0-FreeBSD; note that ripgrep 15.1.0's
    // --files-without-match really does invert this, which is why
    // src/commands/rg/rg-search.ts keeps the opposite rule on purpose.
    const exitCode = anyError ? 2 : anyMatch ? 0 : 1;
    // grep emits text; the pipeline handles encoding.
    return { stdout: quiet ? "" : stdout, stderr, exitCode };
  },
};

/** Safety limit to prevent stack overflow on deeply nested directories */
const MAX_GREP_DEPTH = 256;

/** Whether --include and --exclude let grep search a file. */
function isSelected(path: string, options: GrepOptions): boolean {
  const basename = path.split("/").pop() || path;
  const matches = (glob: string): boolean =>
    matchGlob(basename, glob, { stripQuotes: true });
  if (options.exclude.some(matches)) return false;
  return options.include.length === 0 || options.include.some(matches);
}

/**
 * Add a file, or the files below a directory, to `result`. The path "" is the
 * working directory, whose files are named without a prefix.
 */
async function collectFiles(
  { path, isFile }: FileEntry,
  ctx: RuntimeCommandContext,
  options: GrepOptions,
  budget: GrepTraversalBudget,
  result: FileEntry[],
  depth = 0,
): Promise<"file" | "directory"> {
  if (depth >= MAX_GREP_DEPTH) return "file";
  const fullPath = ctx.fs.resolvePath(ctx.cwd, path || ".");
  try {
    if (isFile === undefined) {
      useTraversalOperation(budget);
      const stat = await ctx.fs.stat(fullPath);
      if (!stat.isFile && !stat.isDirectory) return "file";
      isFile = stat.isFile;
    }
    if (isFile) {
      if (isSelected(path, options)) {
        addTraversalResult(budget);
        result.push({ path, isFile: true });
      }
      return "file";
    }

    const directory = path.replace(/\/$/, "");
    const name = directory.split("/").pop() ?? "";
    if (
      options.excludeDir.some((glob) =>
        matchGlob(name, glob, { stripQuotes: true }),
      )
    ) {
      return "directory";
    }

    useTraversalOperation(budget);
    const entries: { name: string; isFile?: boolean }[] = ctx.fs
      .readdirWithFileTypes
      ? await ctx.fs.readdirWithFileTypes(fullPath)
      : (await ctx.fs.readdir(fullPath)).map((name) => ({ name }));
    for (const entry of entries) {
      useTraversalOperation(budget);
      await collectFiles(
        {
          path: path === "" ? entry.name : `${directory}/${entry.name}`,
          isFile: entry.isFile,
        },
        ctx,
        options,
        budget,
        result,
        depth + 1,
      );
    }
    return "directory";
  } catch (error) {
    rethrowFatalExecutionError(error);
    // Reading it fails again, and is reported then
    if (depth === 0) result.push({ path });
    return "file";
  }
}

// fgrep is equivalent to grep -F
export const fgrepCommand: RuntimeCommand = {
  name: "fgrep",

  async execute(
    args: string[],
    ctx: RuntimeCommandContext,
  ): Promise<ExecResult> {
    // Insert -F at the beginning of args
    return grepCommand.execute(["-F", ...args], ctx);
  },
};

// egrep is equivalent to grep -E
export const egrepCommand: RuntimeCommand = {
  name: "egrep",

  async execute(
    args: string[],
    ctx: RuntimeCommandContext,
  ): Promise<ExecResult> {
    // Insert -E at the beginning of args
    return grepCommand.execute(["-E", ...args], ctx);
  },
};

import type { CommandFuzzInfo } from "../fuzz-flags-types.js";

export const flagsForFuzzing: CommandFuzzInfo = {
  name: "grep",
  flags: [
    { flag: "-E", type: "boolean" },
    { flag: "-F", type: "boolean" },
    { flag: "-P", type: "boolean" },
    { flag: "-i", type: "boolean" },
    { flag: "-v", type: "boolean" },
    { flag: "-w", type: "boolean" },
    { flag: "-x", type: "boolean" },
    { flag: "-c", type: "boolean" },
    { flag: "-l", type: "boolean" },
    { flag: "-L", type: "boolean" },
    { flag: "-n", type: "boolean" },
    { flag: "-h", type: "boolean" },
    { flag: "-o", type: "boolean" },
    { flag: "-q", type: "boolean" },
    { flag: "-r", type: "boolean" },
    { flag: "-m", type: "value", valueHint: "number" },
    { flag: "-A", type: "value", valueHint: "number" },
    { flag: "-B", type: "value", valueHint: "number" },
    { flag: "-C", type: "value", valueHint: "number" },
    { flag: "-e", type: "value", valueHint: "pattern" },
    { flag: "-f", type: "value", valueHint: "path" },
  ],
  stdinType: "text",
  needsArgs: true,
};

export const fgrepFlagsForFuzzing: CommandFuzzInfo = {
  name: "fgrep",
  flags: [],
  stdinType: "text",
  needsArgs: true,
};

export const egrepFlagsForFuzzing: CommandFuzzInfo = {
  name: "egrep",
  flags: [],
  stdinType: "text",
  needsArgs: true,
};
