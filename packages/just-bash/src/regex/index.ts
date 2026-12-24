/**
 * Centralized regex handling for user-provided patterns.
 *
 * This module provides ReDoS-safe regex execution for all user-provided patterns.
 * Currently uses native JavaScript RegExp, designed to be swapped to RE2.
 *
 * Usage:
 *   import { createUserRegex, UserRegex } from '../regex/index.js';
 *
 *   // For user-provided patterns (from grep, sed, awk, bash =~, etc.)
 *   const regex = createUserRegex(userPattern, 'gi');
 *   const matches = regex.match(input);
 *
 *   // For internal patterns (that we control), you can still use RegExp directly
 *   const internalRegex = /^[a-z]+$/;
 */

export { POSIX_CLASSES } from "./posix-classes.js";
export { translatePosixRegex } from "./posix-syntax.js";
export {
  createUserRegex,
  DEFAULT_MAX_REGEX_PATTERN_LENGTH,
  type RegexLike,
  type ReplaceCallback,
  UserRegex,
  type UserRegexLimits,
  type UserRegexOptions,
} from "./user-regex.js";
export { WORD_END, WORD_START, wholeWords } from "./word-edges.js";
