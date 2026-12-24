/**
 * Backslash escapes in AWK strings and regexes
 */

import { decodeBytesToUtf8, unsafeBytesFromLatin1 } from "../../encoding.js";

const SIMPLE_ESCAPES = new Map<string, string>([
  ["n", "\n"],
  ["t", "\t"],
  ["r", "\r"],
  ["f", "\f"],
  ["b", "\b"],
  ["v", "\v"],
  ["a", "\x07"],
  ["\\", "\\"],
  ['"', '"'],
  ["\n", ""], // A string continues on the next line
]);

// \xHH and \NNN are bytes. A run of them can spell one UTF-8 character.
const STRING_ESCAPE = /(?:\\(?:x[0-9a-fA-F]{1,2}|[0-7]{1,3}))+|\\([\s\S])/g;
const REGEX_BYTES = /(?:\\x[89a-fA-F][0-9a-fA-F])+|\\[\s\S]/g;

function decodeByteEscapes(run: string): string {
  const bytes = run.replace(
    /\\(?:x([0-9a-fA-F]+)|([0-7]+))/g,
    (_, hex: string | undefined, octal: string) =>
      String.fromCharCode(
        (hex ? Number.parseInt(hex, 16) : Number.parseInt(octal, 8)) & 0xff,
      ),
  );
  return decodeBytesToUtf8(unsafeBytesFromLatin1(bytes));
}

/**
 * Decode the escapes of a string, whether written in a program, after -v or
 * after -F. The backslash of any other escape stays, so that "\." is still an
 * escaped dot when the string is used as a regex.
 */
export function unescapeString(text: string): string {
  return text.replace(STRING_ESCAPE, (token, ch: string | undefined) =>
    ch === undefined
      ? decodeByteEscapes(token)
      : (SIMPLE_ESCAPES.get(ch) ?? token),
  );
}

/** Join the bytes of characters written as \xe2\x80\x94 in a regex. */
export function decodeRegexBytes(pattern: string): string {
  return pattern.replace(REGEX_BYTES, (token) =>
    /^\\x[89a-fA-F]/.test(token) ? decodeByteEscapes(token) : token,
  );
}
