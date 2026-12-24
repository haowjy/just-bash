import {
  createUserRegex,
  translatePosixRegex,
  type UserRegex,
} from "../../regex/index.js";

/** Compile a sed regex, basic or extended. Throws if it is not valid. */
export function compileSedRegex(
  pattern: string,
  extended = false,
  flags = "",
): UserRegex {
  return createUserRegex(translatePosixRegex(pattern, extended), flags, {
    longestMatch: true,
  });
}

/**
 * Escape pattern space for the `l` (list) command.
 * Shows non-printable characters as escape sequences and ends with $.
 */
export function escapeForList(input: string): string {
  let result = "";
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const code = ch.charCodeAt(0);

    if (ch === "\\") {
      result += "\\\\";
    } else if (ch === "\t") {
      result += "\\t";
    } else if (ch === "\n") {
      result += "$\n";
    } else if (ch === "\r") {
      result += "\\r";
    } else if (ch === "\x07") {
      result += "\\a";
    } else if (ch === "\b") {
      result += "\\b";
    } else if (ch === "\f") {
      result += "\\f";
    } else if (ch === "\v") {
      result += "\\v";
    } else if (code < 32 || code >= 127) {
      // Non-printable: show as octal
      result += `\\${code.toString(8).padStart(3, "0")}`;
    } else {
      result += ch;
    }
  }
  return `${result}$`;
}
