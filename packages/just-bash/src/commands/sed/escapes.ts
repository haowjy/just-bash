/**
 * Backslash escapes in sed scripts
 */

import { decodeBytesToUtf8, unsafeBytesFromLatin1 } from "../../encoding.js";
import type { ReplacementPart } from "./types.js";

const SIMPLE_ESCAPES = new Map<string, string>([
  ["a", "\x07"],
  ["f", "\f"],
  ["n", "\n"],
  ["r", "\r"],
  ["t", "\t"],
  ["v", "\v"],
]);

// \dNNN, \oNNN and \xHH: base and the digits each takes
const NUMERIC_ESCAPE = /\\(?:d([0-9]{1,3})|o([0-7]{1,3})|x([0-9a-fA-F]{1,2}))/y;

function readByteEscape(
  input: string,
  pos: number,
): { byte: number; end: number } | undefined {
  NUMERIC_ESCAPE.lastIndex = pos;
  const match = NUMERIC_ESCAPE.exec(input);
  if (!match) return undefined;
  const [text, decimal, octal, hex] = match;
  const value = decimal
    ? Number.parseInt(decimal, 10)
    : octal
      ? Number.parseInt(octal, 8)
      : Number.parseInt(hex, 16);
  return { byte: value & 0xff, end: pos + text.length };
}

/**
 * Read the character escape at `pos`, if there is one:
 * \a \f \n \r \t \v \cX \dNNN \oNNN \xHH.
 *
 * Numbers are bytes, so escapes that spell one UTF-8 character in a row, such
 * as \xc3\xa9, are read together.
 */
export function readCharEscape(
  input: string,
  pos: number,
): { text: string; end: number } | undefined {
  if (input[pos] !== "\\") return undefined;
  const next = input[pos + 1];
  const simple = SIMPLE_ESCAPES.get(next);
  if (simple !== undefined) return { text: simple, end: pos + 2 };
  if (next === "c" && pos + 2 < input.length) {
    const code = input[pos + 2].toUpperCase().charCodeAt(0);
    return { text: String.fromCharCode(code ^ 0x40), end: pos + 3 };
  }

  let decoded = readByteEscape(input, pos);
  if (!decoded) return undefined;
  let bytes = "";
  let end = pos;
  while (decoded) {
    bytes += String.fromCharCode(decoded.byte);
    end = decoded.end;
    if (decoded.byte < 0x80) break;
    decoded = readByteEscape(input, end);
  }
  return { text: decodeBytesToUtf8(unsafeBytesFromLatin1(bytes)), end };
}

/** Replace the character escapes in a regex with the characters they stand for. */
export function decodeRegexEscapes(pattern: string): string {
  let result = "";
  let i = 0;
  while (i < pattern.length) {
    if (pattern[i] !== "\\") {
      result += pattern[i++];
      continue;
    }
    const decoded = readCharEscape(pattern, i);
    if (decoded) {
      result += decoded.text === "\\" ? "\\\\" : decoded.text;
      i = decoded.end;
    } else if (pattern[i + 1] === "d") {
      // Without digits \d is a plain d, not a digit as in other engines
      result += "d";
      i += 2;
    } else {
      result += pattern.slice(i, i + 2);
      i += 2;
    }
  }
  return result;
}

/** Split the replacement of an `s` command into text, groups and case changes. */
export function parseReplacement(replacement: string): ReplacementPart[] {
  const parts: ReplacementPart[] = [];
  let text = "";
  const push = (part: ReplacementPart): void => {
    if (text) parts.push({ text });
    text = "";
    parts.push(part);
  };

  let i = 0;
  while (i < replacement.length) {
    const ch = replacement[i];
    if (ch === "&") {
      push({ group: 0 });
      i++;
      continue;
    }
    if (ch !== "\\" || i + 1 === replacement.length) {
      text += ch;
      i++;
      continue;
    }
    const decoded = readCharEscape(replacement, i);
    if (decoded) {
      text += decoded.text;
      i = decoded.end;
      continue;
    }
    const next = replacement[i + 1];
    if (next >= "0" && next <= "9") {
      push({ group: Number(next) });
    } else if (
      next === "U" ||
      next === "L" ||
      next === "E" ||
      next === "u" ||
      next === "l"
    ) {
      push({ caseChange: next });
    } else {
      text += next;
    }
    i += 2;
  }
  if (text) parts.push({ text });
  return parts;
}

/** Applies \U, \L, \E, \u and \l to the text that follows them. */
export class CaseConverter {
  private mode: "U" | "L" | "E" = "E";
  private next: "u" | "l" | undefined; // Pending \u or \l

  change(to: "U" | "L" | "E" | "u" | "l"): void {
    if (to === "u" || to === "l") {
      this.next = to;
      return;
    }
    this.mode = to;
    // GNU sed forgets a \u before \L, so \u\L& would not start with a capital
    if (to === "E") this.next = undefined;
  }

  convert(text: string): string {
    if (text === "" || (this.mode === "E" && !this.next)) return text;
    let result = "";
    for (const ch of text) {
      const to = this.next ?? this.mode;
      this.next = undefined;
      if (to === "E") result += ch;
      else result += convertCase(ch, to === "U" || to === "u");
    }
    return result;
  }
}

/** Unlike GNU sed, a character can become two, as ß becomes SS. */
function convertCase(ch: string, upper: boolean): string {
  return upper ? ch.toUpperCase() : ch.toLowerCase();
}
