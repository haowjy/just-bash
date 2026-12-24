/**
 * Decode a byte array as UTF-8 with error recovery.
 * Valid UTF-8 sequences are decoded to their Unicode characters.
 * Invalid bytes are preserved as Latin-1 characters (byte value = char code).
 *
 * This matches bash's behavior for $'\xNN' sequences.
 */
function decodeUtf8WithRecovery(bytes: number[]): string {
  let result = "";
  let i = 0;

  while (i < bytes.length) {
    const b0 = bytes[i];

    // ASCII (0xxxxxxx)
    if (b0 < 0x80) {
      result += String.fromCharCode(b0);
      i++;
      continue;
    }

    // 2-byte sequence (110xxxxx 10xxxxxx)
    if ((b0 & 0xe0) === 0xc0) {
      if (
        i + 1 < bytes.length &&
        (bytes[i + 1] & 0xc0) === 0x80 &&
        b0 >= 0xc2 // Reject overlong sequences
      ) {
        const codePoint = ((b0 & 0x1f) << 6) | (bytes[i + 1] & 0x3f);
        result += String.fromCharCode(codePoint);
        i += 2;
        continue;
      }
      // Invalid or incomplete - output as Latin-1
      result += String.fromCharCode(b0);
      i++;
      continue;
    }

    // 3-byte sequence (1110xxxx 10xxxxxx 10xxxxxx)
    if ((b0 & 0xf0) === 0xe0) {
      if (
        i + 2 < bytes.length &&
        (bytes[i + 1] & 0xc0) === 0x80 &&
        (bytes[i + 2] & 0xc0) === 0x80
      ) {
        // Check for overlong encoding
        if (b0 === 0xe0 && bytes[i + 1] < 0xa0) {
          // Overlong - output first byte as Latin-1
          result += String.fromCharCode(b0);
          i++;
          continue;
        }
        // Check for surrogate range (U+D800-U+DFFF)
        const codePoint =
          ((b0 & 0x0f) << 12) |
          ((bytes[i + 1] & 0x3f) << 6) |
          (bytes[i + 2] & 0x3f);
        if (codePoint >= 0xd800 && codePoint <= 0xdfff) {
          // Invalid surrogate - output first byte as Latin-1
          result += String.fromCharCode(b0);
          i++;
          continue;
        }
        result += String.fromCharCode(codePoint);
        i += 3;
        continue;
      }
      // Invalid or incomplete - output as Latin-1
      result += String.fromCharCode(b0);
      i++;
      continue;
    }

    // 4-byte sequence (11110xxx 10xxxxxx 10xxxxxx 10xxxxxx)
    if ((b0 & 0xf8) === 0xf0 && b0 <= 0xf4) {
      if (
        i + 3 < bytes.length &&
        (bytes[i + 1] & 0xc0) === 0x80 &&
        (bytes[i + 2] & 0xc0) === 0x80 &&
        (bytes[i + 3] & 0xc0) === 0x80
      ) {
        // Check for overlong encoding
        if (b0 === 0xf0 && bytes[i + 1] < 0x90) {
          // Overlong - output first byte as Latin-1
          result += String.fromCharCode(b0);
          i++;
          continue;
        }
        const codePoint =
          ((b0 & 0x07) << 18) |
          ((bytes[i + 1] & 0x3f) << 12) |
          ((bytes[i + 2] & 0x3f) << 6) |
          (bytes[i + 3] & 0x3f);
        // Check for valid range (U+10000 to U+10FFFF)
        if (codePoint > 0x10ffff) {
          // Invalid - output first byte as Latin-1
          result += String.fromCharCode(b0);
          i++;
          continue;
        }
        result += String.fromCodePoint(codePoint);
        i += 4;
        continue;
      }
      // Invalid or incomplete - output as Latin-1
      result += String.fromCharCode(b0);
      i++;
      continue;
    }

    // Invalid lead byte (10xxxxxx or 11111xxx) - output as Latin-1
    result += String.fromCharCode(b0);
    i++;
  }

  return result;
}

const HEX = /\\x([0-9a-fA-F]{1,2})/y;
const OCTAL = /\\([0-7]{1,3})/y;
const OCTAL_AFTER_ZERO = /\\0([0-7]{0,3})/y;
const OCTAL_EITHER = /\\(0[0-7]{0,3}|[1-7][0-7]{0,2})/y;
/** How octal is written: `\NNN` in $'...' and printf, `\0NNN` in echo, both in %b */
type OctalForm = "\\NNN" | "\\0NNN" | "both";

function octalPattern(form: OctalForm): typeof OCTAL {
  switch (form) {
    case "\\NNN":
      return OCTAL;
    case "\\0NNN":
      return OCTAL_AFTER_ZERO;
    case "both":
      return OCTAL_EITHER;
  }
}

/**
 * Read the escapes at `start` that stand for bytes, in hex (`\xHH`) or octal.
 * Bytes in a row may spell one character, so they are decoded together.
 * Undefined when there is none at `start`.
 */
export function readByteEscapes(
  source: string,
  start: number,
  octalForm: OctalForm,
): { text: string; end: number } | undefined {
  const octal = octalPattern(octalForm);
  const bytes: number[] = [];
  let end = start;
  while (source[end] === "\\") {
    HEX.lastIndex = end;
    octal.lastIndex = end;
    const hexMatch = HEX.exec(source);
    const match = hexMatch ?? octal.exec(source);
    if (!match) break;
    bytes.push(Number.parseInt(match[1] || "0", hexMatch ? 16 : 8) & 0xff);
    end += match[0].length;
  }
  return bytes.length > 0
    ? { text: decodeUtf8WithRecovery(bytes), end }
    : undefined;
}
