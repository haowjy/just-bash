/**
 * AWK Type Conversion Helpers
 *
 * Pure functions for type conversion and truthiness checking.
 */

import { createUserRegex, type UserRegex } from "../../../regex/index.js";
import { formatNumber } from "../number-format.js";
import type { AwkValue } from "./types.js";

/**
 * Check if a value is truthy in AWK.
 * - Numbers: truthy if non-zero
 * - Empty string: falsy
 * - String "0": falsy (canonical string representation of zero)
 * - All other non-empty strings: truthy (including "00", "0.0", etc.)
 */
export function isTruthy(val: AwkValue): boolean {
  if (typeof val === "number") {
    return val !== 0;
  }
  // Empty string is always falsy
  if (val === "") {
    return false;
  }
  // Only the exact string "0" is falsy (canonical representation of zero)
  // Other numeric-looking strings like "00", "0.0" are truthy as strings
  if (val === "0") {
    return false;
  }
  // All other non-empty strings are truthy
  return true;
}

/**
 * Convert an AWK value to a number.
 * Strings are parsed as floats, empty/non-numeric strings become 0.
 */
export function toNumber(val: AwkValue): number {
  if (typeof val === "number") return val;
  const n = parseFloat(val);
  return Number.isNaN(n) ? 0 : n;
}

/** Whether print and string conversion write a number out in full. */
export function isPlainInteger(val: number): boolean {
  return Number.isInteger(val) && Math.abs(val) < Number.MAX_SAFE_INTEGER;
}

/**
 * Convert an AWK value to a string. Numbers that are not integers get six
 * digits, as with the default CONVFMT of %.6g.
 */
export function toAwkString(val: AwkValue): string {
  if (typeof val === "string") return val;
  if (isPlainInteger(val)) return String(val);
  return formatNumber("g", val, { flags: "", width: 0, precision: 6 });
}

/**
 * Check if a value looks like a number for comparison purposes.
 */
export function looksLikeNumber(val: AwkValue): boolean {
  if (typeof val === "number") return true;
  const s = String(val).trim();
  if (s === "") return false;
  return !Number.isNaN(Number(s));
}

/** Compile an AWK regex. Throws if it is not valid, which ends the program. */
export function createAwkRegex(pattern: string, flags = ""): UserRegex {
  return createUserRegex(pattern, flags, { longestMatch: true });
}

/**
 * Test if a string matches a regex pattern.
 */
export function matchRegex(pattern: string, text: string): boolean {
  return createAwkRegex(pattern).test(text);
}
