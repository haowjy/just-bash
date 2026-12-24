import type { ExecResult } from "../../types.js";
import { unknownOption } from "../help.js";
import type { RegexMode } from "../search-engine/index.js";

export interface GrepOptions {
  mode: RegexMode;
  /** Values of -e, or the first operand when there is no -e and no -f */
  patterns: string[];
  /** Paths given to -f, in argument order. "-" means standard input. */
  patternFiles: string[];
  operands: string[];
  ignoreCase: boolean;
  invertMatch: boolean;
  wholeWord: boolean;
  lineRegexp: boolean;
  countOnly: boolean;
  filesWithMatches: boolean;
  filesWithoutMatch: boolean;
  /** End the names that -l and -L print with a NUL instead of a newline */
  nullAfterName: boolean;
  onlyMatching: boolean;
  quiet: boolean;
  noMessages: boolean;
  showLineNumbers: boolean;
  /** -H or -h. Unset: decided by what is searched. */
  showFilename: boolean | undefined;
  /** The name to print for standard input */
  label: string;
  maxCount: number | undefined;
  beforeContext: number;
  afterContext: number;
  /** Printed between groups of context lines, or null for nothing */
  groupSeparator: string | null;
  directories: "read" | "skip" | "recurse";
  include: string[];
  exclude: string[];
  excludeDir: string[];
}

const LONG_OPTIONS: ReadonlyMap<string, string> = new Map([
  ["extended-regexp", "E"],
  ["fixed-strings", "F"],
  ["basic-regexp", "G"],
  ["perl-regexp", "P"],
  ["regexp", "e"],
  ["file", "f"],
  ["ignore-case", "i"],
  ["no-ignore-case", "no-ignore-case"],
  ["invert-match", "v"],
  ["word-regexp", "w"],
  ["line-regexp", "x"],
  ["count", "c"],
  ["files-with-matches", "l"],
  ["files-without-match", "L"],
  ["null", "Z"],
  ["only-matching", "o"],
  ["quiet", "q"],
  ["silent", "q"],
  ["no-messages", "s"],
  ["line-number", "n"],
  ["with-filename", "H"],
  ["no-filename", "h"],
  ["label", "label"],
  ["max-count", "m"],
  ["after-context", "A"],
  ["before-context", "B"],
  ["context", "C"],
  ["group-separator", "group-separator"],
  ["no-group-separator", "no-group-separator"],
  ["directories", "d"],
  ["recursive", "r"],
  ["dereference-recursive", "R"],
  ["include", "include"],
  ["exclude", "exclude"],
  ["exclude-dir", "exclude-dir"],
  ["text", "a"],
  ["binary", "U"],
  ["binary-files", "binary-files"],
  ["line-buffered", "line-buffered"],
  ["color", "color"],
  ["colour", "color"],
]);

const TAKES_VALUE: ReadonlySet<string> = new Set([
  "e",
  "f",
  "m",
  "A",
  "B",
  "C",
  "d",
  "label",
  "group-separator",
  "include",
  "exclude",
  "exclude-dir",
  "binary-files",
]);

const SHORT_OPTIONS = "EFGPefiyvwxclLZoqsnHhmABCdrRaIU";

/** Exit code 1 would say that nothing matched. */
function invalidOption(option: string): ExecResult {
  return { ...unknownOption("grep", option), exitCode: 2 };
}

function usageError(message: string): ExecResult {
  return { stdout: "", stderr: `grep: ${message}\n`, exitCode: 2 };
}

/** Apply one option. Returns what is wrong with its value, if anything. */
function applyOption(
  options: GrepOptions,
  name: string,
  value: string,
): string | undefined {
  switch (name) {
    case "E":
      options.mode = "extended";
      break;
    case "F":
      options.mode = "fixed";
      break;
    case "G":
      options.mode = "basic";
      break;
    case "P":
      options.mode = "perl";
      break;
    case "e":
      options.patterns.push(value);
      break;
    case "f":
      options.patternFiles.push(value);
      break;
    case "i":
    case "y":
      options.ignoreCase = true;
      break;
    case "no-ignore-case":
      options.ignoreCase = false;
      break;
    case "v":
      options.invertMatch = true;
      break;
    case "w":
      options.wholeWord = true;
      break;
    case "x":
      options.lineRegexp = true;
      break;
    case "c":
      options.countOnly = true;
      break;
    case "l":
      options.filesWithMatches = true;
      break;
    case "L":
      options.filesWithoutMatch = true;
      break;
    case "Z":
      options.nullAfterName = true;
      break;
    case "o":
      options.onlyMatching = true;
      break;
    case "q":
      options.quiet = true;
      break;
    case "s":
      options.noMessages = true;
      break;
    case "n":
      options.showLineNumbers = true;
      break;
    case "H":
      options.showFilename = true;
      break;
    case "h":
      options.showFilename = false;
      break;
    case "label":
      options.label = value;
      break;
    case "m":
      if (!/^\d+$/.test(value)) return "invalid max count";
      options.maxCount = Number(value);
      break;
    case "A":
    case "B":
    case "C":
      if (!/^\d+$/.test(value)) {
        return `${value}: invalid context length argument`;
      }
      if (name !== "B") options.afterContext = Number(value);
      if (name !== "A") options.beforeContext = Number(value);
      break;
    case "group-separator":
      options.groupSeparator = value;
      break;
    case "no-group-separator":
      options.groupSeparator = null;
      break;
    case "d":
      if (value !== "read" && value !== "skip" && value !== "recurse") {
        return `invalid argument '${value}' for '--directories'`;
      }
      options.directories = value;
      break;
    case "r":
    case "R":
      options.directories = "recurse";
      break;
    case "include":
      options.include.push(value);
      break;
    case "exclude":
      options.exclude.push(value);
      break;
    case "exclude-dir":
      options.excludeDir.push(value);
      break;
    // a, I, U, binary-files, line-buffered, color: every file is read as text,
    // and output is neither held back nor colored
  }
  return undefined;
}

export function parseGrepOptions(
  args: string[],
): { options: GrepOptions } | { error: ExecResult } | "help" {
  const options: GrepOptions = {
    mode: "basic",
    patterns: [],
    patternFiles: [],
    operands: [],
    ignoreCase: false,
    invertMatch: false,
    wholeWord: false,
    lineRegexp: false,
    countOnly: false,
    filesWithMatches: false,
    filesWithoutMatch: false,
    nullAfterName: false,
    onlyMatching: false,
    quiet: false,
    noMessages: false,
    showLineNumbers: false,
    showFilename: undefined,
    label: "(standard input)",
    maxCount: undefined,
    beforeContext: 0,
    afterContext: 0,
    groupSeparator: "--",
    directories: "read",
    include: [],
    exclude: [],
    excludeDir: [],
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") {
      options.operands.push(...args.slice(i + 1));
      break;
    }
    if (arg === "-" || !arg.startsWith("-")) {
      options.operands.push(arg);
      continue;
    }
    if (arg === "--help") return "help";
    if (arg.startsWith("--")) {
      const equals = arg.indexOf("=");
      const long = equals === -1 ? arg.slice(2) : arg.slice(2, equals);
      let value = equals === -1 ? undefined : arg.slice(equals + 1);
      const name = LONG_OPTIONS.get(long);
      const takesValue = name !== undefined && TAKES_VALUE.has(name);
      if (
        name === undefined ||
        (value !== undefined && !takesValue && name !== "color")
      ) {
        return { error: invalidOption(arg) };
      }
      if (value === undefined && takesValue) {
        if (++i >= args.length) {
          return { error: usageError(`option '${arg}' requires an argument`) };
        }
        value = args[i];
      }
      const problem = applyOption(options, name, value ?? "");
      if (problem) return { error: usageError(problem) };
      continue;
    }
    for (let j = 1; j < arg.length; j++) {
      const letter = arg[j];
      let name = letter;
      let value = "";
      if (letter >= "0" && letter <= "9") {
        // -NUM is -C NUM
        name = "C";
        value = letter;
        while (arg[j + 1] >= "0" && arg[j + 1] <= "9") value += arg[++j];
      } else if (!SHORT_OPTIONS.includes(letter)) {
        return { error: invalidOption(`-${letter}`) };
      } else if (TAKES_VALUE.has(letter)) {
        // The rest of the argument, or else the next one, is the value
        value = arg.slice(j + 1);
        j = arg.length;
        if (value === "") {
          if (++i >= args.length) {
            return {
              error: usageError(`option requires an argument -- '${letter}'`),
            };
          }
          value = args[i];
        }
      }
      const problem = applyOption(options, name, value);
      if (problem) return { error: usageError(problem) };
    }
  }

  if (options.patterns.length === 0 && options.patternFiles.length === 0) {
    if (options.operands.length === 0) {
      return { error: usageError("missing pattern") };
    }
    options.patterns.push(...options.operands.splice(0, 1));
  }
  if (
    options.nullAfterName &&
    !options.filesWithMatches &&
    !options.filesWithoutMatch
  ) {
    return { error: usageError("-Z is only supported with -l and -L") };
  }
  return { options };
}
