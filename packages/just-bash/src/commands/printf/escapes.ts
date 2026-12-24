/**
 * Shared escape sequence and formatting utilities
 * Used by printf command and find -printf
 */

import { readByteEscapes } from "../../byte-escapes.js";
import { utf8ByteLength } from "../../encoding.js";
import { ExecutionLimitError } from "../../interpreter/errors.js";

export { utf8ByteLength } from "../../encoding.js";

const DEFAULT_MAX_FORMAT_BYTES: number = 10 * 1024 * 1024;

export function assertFormattingInteger(
  value: number,
  maxBytes: number,
  kind: "width" | "precision",
): void {
  const magnitude = kind === "width" ? Math.abs(value) : value;
  if (
    !Number.isFinite(value) ||
    !Number.isSafeInteger(value) ||
    magnitude < 0 ||
    magnitude > maxBytes
  ) {
    throw new ExecutionLimitError(
      `format ${kind} limit exceeded (${maxBytes} bytes)`,
      "string_length",
    );
  }
}

/**
 * Apply width and alignment to a string value
 * Supports: width (right-justify), -width (left-justify), .precision (truncate)
 * @param value - The string value to format
 * @param width - The field width (negative for left-justify)
 * @param precision - Maximum length (-1 for no limit)
 */
export function applyWidth(
  value: string,
  width: number,
  precision: number,
  maxBytes: number = DEFAULT_MAX_FORMAT_BYTES,
): string {
  assertFormattingInteger(width, maxBytes, "width");
  if (precision !== -1) {
    assertFormattingInteger(precision, maxBytes, "precision");
  }
  let result = value;

  // Apply precision (truncate)
  if (precision >= 0 && result.length > precision) {
    result = result.slice(0, precision);
  }

  // Apply width
  const absWidth = Math.abs(width);
  if (absWidth > result.length) {
    const prospectiveBytes = utf8ByteLength(result) + absWidth - result.length;
    if (prospectiveBytes > maxBytes) {
      throw new ExecutionLimitError(
        `formatted value size limit exceeded (${maxBytes} bytes)`,
        "string_length",
      );
    }
    if (width < 0) {
      // Left-justify
      result = result.padEnd(absWidth, " ");
    } else {
      // Right-justify
      result = result.padStart(absWidth, " ");
    }
  }

  if (utf8ByteLength(result) > maxBytes) {
    throw new ExecutionLimitError(
      `formatted value size limit exceeded (${maxBytes} bytes)`,
      "string_length",
    );
  }

  return result;
}

/**
 * Parse a width/precision spec from a format directive
 * Returns: [width, precision, charsConsumed]
 * width: positive for right-justify, negative for left-justify
 * precision: -1 if not specified
 */
export function parseWidthPrecision(
  format: string,
  startIndex: number,
  maxBytes: number = DEFAULT_MAX_FORMAT_BYTES,
): [number, number, number] {
  let i = startIndex;
  let width = 0;
  let precision = -1;
  let leftJustify = false;

  // Check for - flag (left-justify)
  if (i < format.length && format[i] === "-") {
    leftJustify = true;
    i++;
  }

  // Parse width
  while (i < format.length && /\d/.test(format[i])) {
    width = width * 10 + parseInt(format[i], 10);
    i++;
  }

  // Parse precision
  if (i < format.length && format[i] === ".") {
    i++;
    precision = 0;
    while (i < format.length && /\d/.test(format[i])) {
      precision = precision * 10 + parseInt(format[i], 10);
      i++;
    }
  }

  // Apply left-justify as negative width
  if (leftJustify && width > 0) {
    width = -width;
  }

  assertFormattingInteger(width, maxBytes, "width");
  if (precision !== -1) {
    assertFormattingInteger(precision, maxBytes, "precision");
  }

  return [width, precision, i - startIndex];
}

/**
 * Process escape sequences in a string
 * Handles: \n, \t, \r, \\, \a, \b, \f, \v, \e, \0NNN (octal), \xHH (hex),
 *          \uHHHH (unicode), \UHHHHHHHH (unicode)
 */
export function processEscapes(
  str: string,
  maxBytes: number = DEFAULT_MAX_FORMAT_BYTES,
): string {
  if (utf8ByteLength(str) > maxBytes) {
    throw new ExecutionLimitError(
      `escaped string size limit exceeded (${maxBytes} bytes)`,
      "string_length",
    );
  }
  let result = "";
  let i = 0;

  while (i < str.length) {
    if (str[i] === "\\" && i + 1 < str.length) {
      const bytes = readByteEscapes(str, i, "\\NNN");
      if (bytes) {
        [result, i] = [result + bytes.text, bytes.end];
        continue;
      }
      const next = str[i + 1];
      switch (next) {
        case "n":
          result += "\n";
          i += 2;
          break;
        case "t":
          result += "\t";
          i += 2;
          break;
        case "r":
          result += "\r";
          i += 2;
          break;
        case "\\":
          result += "\\";
          i += 2;
          break;
        case "a":
          result += "\x07";
          i += 2;
          break;
        case "b":
          result += "\b";
          i += 2;
          break;
        case "f":
          result += "\f";
          i += 2;
          break;
        case "v":
          result += "\v";
          i += 2;
          break;
        case "e":
        case "E":
          // Escape character (0x1B) - used for ANSI color codes
          result += "\x1b";
          i += 2;
          break;
        case "u": {
          // Unicode escape \uHHHH (1-4 hex digits)
          let hex = "";
          let j = i + 2;
          while (j < str.length && j < i + 6 && /[0-9a-fA-F]/.test(str[j])) {
            hex += str[j];
            j++;
          }
          if (hex) {
            result += String.fromCodePoint(parseInt(hex, 16));
            i = j;
          } else {
            result += "\\u";
            i += 2;
          }
          break;
        }
        case "U": {
          // Unicode escape \UHHHHHHHH (1-8 hex digits)
          let hex = "";
          let j = i + 2;
          while (j < str.length && j < i + 10 && /[0-9a-fA-F]/.test(str[j])) {
            hex += str[j];
            j++;
          }
          if (hex) {
            result += String.fromCodePoint(parseInt(hex, 16));
            i = j;
          } else {
            result += "\\U";
            i += 2;
          }
          break;
        }
        default:
          result += str[i];
          i++;
      }
    } else {
      result += str[i];
      i++;
    }
  }

  return result;
}
