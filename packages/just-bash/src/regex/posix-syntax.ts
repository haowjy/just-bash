import { ExecutionLimitError } from "../interpreter/errors.js";
import { DEFAULT_MAX_REGEX_PATTERN_LENGTH } from "./user-regex.js";
import { WORD_END, WORD_START } from "./word-edges.js";

const GNU_ANCHORS: ReadonlyMap<string, string> = new Map([
  ["\\<", WORD_START],
  ["\\>", WORD_END],
  ["\\`", "\\A"],
  ["\\'", "\\z"],
]);
const BSD_WORD_EDGES: ReadonlyMap<string, string> = new Map([
  ["[[:<:]]", WORD_START],
  ["[[:>:]]", WORD_END],
]);
const POSIX_CLASS = /\[:[a-z]{1,6}:\]/y;
const OPEN_INTERVAL = /\{,\d+\\?\}/y;
/** What the engine reads as an escape between brackets */
const BRACKET_ESCAPE = /[\\\-[^dDwWsSnrtfvxpPuU0-7.*+?(){}|$/]/;
/** Special after a backslash in a basic regex, and without one in an extended */
const OPERATORS = "+?|(){}";

/**
 * Copy the bracket expression at `start`, where a backslash and an opening
 * bracket stand for themselves. Returns it and the index after it.
 */
function translateBrackets(pattern: string, start: number): [string, number] {
  let result = "[";
  let i = start + 1;
  if (pattern[i] === "^") {
    result += "^";
    i++;
  }
  // Right after the opening, ] is one of the characters
  if (pattern[i] === "]") {
    result += "\\]";
    i++;
  }
  while (i < pattern.length && pattern[i] !== "]") {
    const char = pattern[i];
    if (char === "[") {
      POSIX_CLASS.lastIndex = i;
      const posixClass = POSIX_CLASS.exec(pattern);
      // The engine reports a malformed class such as [:foo,:]
      const isClass = pattern[i + 1] === ":";
      result += posixClass ? posixClass[0] : isClass ? "[" : "\\[";
      i += posixClass ? posixClass[0].length : 1;
    } else if (char === "\\") {
      const next = pattern[i + 1] ?? "";
      const isEscape = BRACKET_ESCAPE.test(next);
      result += isEscape ? char + next : "\\\\";
      i += isEscape ? 2 : 1;
    } else {
      result += char;
      i++;
    }
  }
  // Without a closing bracket the engine reports the mistake
  return i < pattern.length ? [`${result}]`, i + 1] : [result, i];
}

/**
 * Write a POSIX regex, basic or extended, with the GNU additions, the way the
 * engine reads it.
 */
export function translatePosixRegex(
  pattern: string,
  extended: boolean,
): string {
  if (pattern.length > DEFAULT_MAX_REGEX_PATTERN_LENGTH) {
    throw new ExecutionLimitError(
      `regular expression pattern length limit exceeded (${DEFAULT_MAX_REGEX_PATTERN_LENGTH})`,
      "string_length",
    );
  }

  let result = "";
  // In a basic regex, ^ is an anchor only at the start of the pattern, of a
  // group and of an alternative. A * there, or after that ^, is a plain one.
  let atStart = true;
  let afterAnchor = false;
  let i = 0;
  while (i < pattern.length) {
    const isStart = atStart;
    const isAfterAnchor = afterAnchor;
    atStart = false;
    afterAnchor = false;
    const char = pattern[i];

    if (char === "[") {
      const wordEdge = BSD_WORD_EDGES.get(pattern.slice(i, i + 7));
      if (wordEdge !== undefined) {
        result += wordEdge;
        i += 7;
        continue;
      }
      const [brackets, end] = translateBrackets(pattern, i);
      result += brackets;
      i = end;
      continue;
    }

    const isEscaped = char === "\\" && i + 1 < pattern.length;
    const token = isEscaped ? pattern.slice(i, i + 2) : char;
    const plain = isEscaped ? token[1] : token;
    i += token.length;

    if (OPERATORS.includes(plain)) {
      if (isEscaped === extended) {
        result += `\\${plain}`;
        continue;
      }
      atStart = plain === "(" || plain === "|";
      OPEN_INTERVAL.lastIndex = i - 1;
      result += plain === "{" && OPEN_INTERVAL.test(pattern) ? "{0" : plain;
      continue;
    }
    if (isEscaped || extended) {
      result += GNU_ANCHORS.get(token) ?? token;
      continue;
    }
    if (char === "*" && (isStart || isAfterAnchor)) {
      result += "\\*";
      continue;
    }
    if (char === "^") {
      result += isStart ? "^" : "\\^";
      afterAnchor = isStart;
      continue;
    }
    if (char === "$") {
      const isEnd =
        i === pattern.length ||
        pattern.startsWith("\\)", i) ||
        pattern.startsWith("\\|", i);
      result += isEnd ? "$" : "\\$";
      continue;
    }
    result += char;
  }
  return result;
}
