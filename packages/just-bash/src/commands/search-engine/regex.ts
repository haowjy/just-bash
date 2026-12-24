/**
 * Regex building utilities for search commands
 */

import { ExecutionLimitError } from "../../interpreter/errors.js";
import {
  createUserRegex,
  DEFAULT_MAX_REGEX_PATTERN_LENGTH,
  translatePosixRegex,
  type UserRegex,
  WORD_END,
  WORD_START,
  wholeWords,
} from "../../regex/index.js";

export type RegexMode = "basic" | "extended" | "fixed" | "perl";

export interface RegexOptions {
  mode: RegexMode;
  ignoreCase?: boolean;
  wholeWord?: boolean;
  lineRegexp?: boolean;
  multiline?: boolean;
  /** Makes . match newlines in multiline mode (ripgrep --multiline-dotall) */
  multilineDotall?: boolean;
}

export interface RegexResult {
  regex: UserRegex;
  /** If \K was used, this is the 1-based index of the capture group containing the "real" match */
  kResetGroup?: number;
  /**
   * Optional fast-path filter: if every needle is absent from a line via
   * String.indexOf, the regex is guaranteed not to match and RE2 can be skipped.
   * Extracted only for patterns where it is provably safe (literal alternatives,
   * optionally between word edges). Null for anything more complex.
   */
  preFilter?: PreFilter;
}

export interface PreFilter {
  /** Any one of these substrings must appear in a matching line (OR semantics). */
  needles: string[];
  /** When true, both needles and the line must be lowercased before indexOf. */
  ignoreCase: boolean;
}

/**
 * Build a JavaScript RegExp from a pattern with the specified mode
 */
export function buildRegex(
  pattern: string,
  options: RegexOptions,
): RegexResult {
  if (pattern.length > DEFAULT_MAX_REGEX_PATTERN_LENGTH) {
    throw new ExecutionLimitError(
      `regular expression pattern length limit exceeded (${DEFAULT_MAX_REGEX_PATTERN_LENGTH})`,
      "string_length",
    );
  }

  let regexPattern: string;
  let kResetGroup: number | undefined;

  switch (options.mode) {
    case "fixed":
      // Escape all regex special characters for literal match
      regexPattern = pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      break;
    case "perl": {
      regexPattern = pattern
        // \< is a plain < here
        .replace(/\\[\s\S]/g, (token) =>
          token === "\\<" ? "<" : token === "\\>" ? ">" : token,
        )
        .replaceAll("[[:<:]]", WORD_START)
        .replaceAll("[[:>:]]", WORD_END)
        // Convert (?P<name>...) to JavaScript's (?<name>...) syntax
        .replace(/\(\?P<([^>]+)>/g, "(?<$1>");
      regexPattern = handleQuoteMetachars(regexPattern);
      // Handle \x{NNNN} Unicode code points -> \u{NNNN}
      regexPattern = handleUnicodeCodePoints(regexPattern);
      // Handle \K (Perl regex reset match start)
      const kResult = handlePerlKReset(regexPattern);
      regexPattern = kResult.pattern;
      kResetGroup = kResult.kResetGroup;
      break;
    }
    default:
      regexPattern = translatePosixRegex(pattern, options.mode === "extended");
      break;
  }

  const preFilter = extractPreFilter(regexPattern, options.ignoreCase ?? false);

  if (options.wholeWord) {
    regexPattern = wholeWords(regexPattern);
  }
  if (options.lineRegexp) {
    // Wrap in a non-capturing group so alternation binds inside the anchors:
    // a|b must become ^(?:a|b)$, not ^a|b$ (which anchors only the outer
    // alternatives). Matters for multi-pattern grep (-e/-f) with -x.
    regexPattern = `^(?:${regexPattern})$`;
  }

  // Build flags:
  // - g: global matching
  // - i: case insensitive
  // - m: multiline (^ and $ match at line boundaries)
  // - s: dotall (. matches newlines)
  // - u: unicode (needed for \u{NNNN} syntax)
  const needsUnicode = /\\u\{[0-9A-Fa-f]+\}/.test(regexPattern);
  const flags =
    "g" +
    (options.ignoreCase ? "i" : "") +
    (options.multiline ? "m" : "") +
    (options.multilineDotall ? "s" : "") +
    (needsUnicode ? "u" : "");
  return {
    regex: createUserRegex(regexPattern, flags, {
      longestMatch: options.mode !== "perl",
    }),
    kResetGroup,
    preFilter: preFilter ?? undefined,
  };
}

/**
 * Try to extract a set of literal substrings, at least one of which must
 * appear in any line that matches the pattern. Returns null when no safe
 * extraction is possible (e.g., the pattern uses quantifiers or character
 * classes that can match zero or arbitrary text).
 *
 * Recognised shapes (covers the bulk of grep usage):
 *   - bare literal:        "interface"   -> ["interface"]
 *   - escaped literal:     "Promise\\(" -> ["Promise("]
 *   - between word edges:  "\\btype\\b" or "\\<type\\>" -> ["type"]
 *   - alternation:         "interface|type" -> ["interface", "type"]
 *
 * Anchors (^, $) and any quantifier or character class disable extraction.
 * False positives are fine (we just run the regex anyway); false negatives
 * would be bugs (skipping a line that the regex would match).
 */
function extractPreFilter(
  jsPattern: string,
  ignoreCase: boolean,
): PreFilter | null {
  let core = jsPattern;
  const before = [WORD_START, "\\b"].find((edge) => core.startsWith(edge));
  const after = [WORD_END, "\\b"].find((edge) => core.endsWith(edge));
  if (before && after && core.length >= before.length + after.length) {
    core = core.slice(before.length, core.length - after.length);
  }

  if (core.length === 0) return null;

  const alternatives = splitTopLevelAlternation(core);
  if (alternatives === null) return null;

  const needles: string[] = [];
  for (const alt of alternatives) {
    const literal = literalFromAlternative(alt);
    if (literal === null || literal.length === 0) return null;
    needles.push(literal);
  }

  if (needles.length === 0) return null;

  return {
    needles: ignoreCase ? needles.map((n) => n.toLowerCase()) : needles,
    ignoreCase,
  };
}

/**
 * Split a regex pattern on top-level | (alternation), respecting escapes,
 * grouping parens, and character classes. Returns null if structure is malformed.
 */
function splitTopLevelAlternation(pattern: string): string[] | null {
  const parts: string[] = [];
  let depth = 0;
  let inClass = false;
  let last = 0;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "\\") {
      i++; // skip the escaped char
      continue;
    }
    if (inClass) {
      if (c === "]") inClass = false;
      continue;
    }
    if (c === "[") inClass = true;
    else if (c === "(") depth++;
    else if (c === ")") {
      depth--;
      if (depth < 0) return null;
    } else if (c === "|" && depth === 0) {
      parts.push(pattern.slice(last, i));
      last = i + 1;
    }
  }
  if (depth !== 0 || inClass) return null;
  parts.push(pattern.slice(last));
  return parts;
}

/**
 * Return the literal string represented by a regex alternative, or null if
 * the alternative contains any regex metacharacter that could match
 * something other than itself (quantifier, anchor, character class, group, dot).
 */
function literalFromAlternative(alt: string): string | null {
  // Strip a leading unescaped ^ anchor.
  let inner = alt;
  if (inner.startsWith("^")) {
    inner = inner.slice(1);
  }
  // Strip a trailing unescaped $ anchor. Walk back the run of trailing
  // backslashes: $ is an anchor iff that run has even length.
  if (inner.endsWith("$")) {
    let bs = 0;
    for (let i = inner.length - 2; i >= 0 && inner[i] === "\\"; i--) bs++;
    if (bs % 2 === 0) {
      inner = inner.slice(0, -1);
    }
  }
  // Anchor-only alternative — no useful needle.
  if (inner.length === 0) return null;

  let out = "";
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === "\\") {
      const next = inner[i + 1];
      if (next === undefined) return null;
      // Reject escapes that aren't simple literal substitutions.
      // \n, \t, \r are literal whitespace — fine. \d, \w, \s, \b, \B etc.
      // match character classes or zero-width assertions — reject.
      if (/[dDwWsSbBAZzGQE0-9ckpPNXRxuU]/.test(next)) return null;
      // Translate common escape sequences to their literal char.
      if (next === "n") out += "\n";
      else if (next === "t") out += "\t";
      else if (next === "r") out += "\r";
      else if (next === "f") out += "\f";
      else if (next === "v") out += "\v";
      else out += next; // \. \* \+ \? \^ \$ \( \) \[ \] \{ \} \| \\ \/ etc.
      i++;
      continue;
    }
    // Any unescaped regex metacharacter disqualifies the alternative.
    if (/[.*+?^${}()|[\]]/.test(c)) return null;
    out += c;
  }
  return out;
}

/**
 * Handle \Q...\E (quote metacharacters).
 * Everything between \Q and \E is treated as literal text.
 * If \E is missing, quotes until end of pattern.
 */
function handleQuoteMetachars(pattern: string): string {
  let result = "";
  let i = 0;

  while (i < pattern.length) {
    // Check for \Q
    if (
      pattern[i] === "\\" &&
      i + 1 < pattern.length &&
      pattern[i + 1] === "Q"
    ) {
      // Skip \Q
      i += 2;

      // Find matching \E or end of string
      let quoted = "";
      while (i < pattern.length) {
        if (
          pattern[i] === "\\" &&
          i + 1 < pattern.length &&
          pattern[i + 1] === "E"
        ) {
          // Found \E, skip it
          i += 2;
          break;
        }
        quoted += pattern[i];
        i++;
      }

      // Escape all regex metacharacters in the quoted section
      result += quoted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    } else {
      result += pattern[i];
      i++;
    }
  }

  return result;
}

/**
 * Handle \x{NNNN} Unicode code points.
 * Converts Perl's \x{NNNN} to JavaScript's \u{NNNN}.
 */
function handleUnicodeCodePoints(pattern: string): string {
  // Convert \x{NNNN} to \u{NNNN}
  // The pattern matches \x{ followed by hex digits and }
  return pattern.replace(/\\x\{([0-9A-Fa-f]+)\}/g, "\\u{$1}");
}

/**
 * Handle Perl's \K (keep/reset match start) operator.
 * \K causes everything matched before it to be excluded from the final match result.
 *
 * We emulate this by:
 * 1. Wrapping the part before \K in a non-capturing group
 * 2. Wrapping the part after \K in a capturing group
 * 3. Returning the index of that capturing group so the matcher can use it
 */
function handlePerlKReset(pattern: string): {
  pattern: string;
  kResetGroup?: number;
} {
  // Find \K that's not escaped (not preceded by odd number of backslashes)
  // We need to find \K that represents the reset operator, not a literal \\K
  const kIndex = findUnescapedK(pattern);

  if (kIndex === -1) {
    return { pattern };
  }

  const before = pattern.slice(0, kIndex);
  const after = pattern.slice(kIndex + 2); // Skip \K

  // Count existing capturing groups before the split to determine our group number
  const groupsBefore = countCapturingGroups(before);

  // Wrap: (?:before)(after) - non-capturing for prefix, capturing for the part we want
  const newPattern = `(?:${before})(${after})`;

  return {
    pattern: newPattern,
    // The capturing group for "after" will be groupsBefore + 1
    kResetGroup: groupsBefore + 1,
  };
}

/**
 * Find the index of \K in a pattern, ignoring escaped backslashes
 */
function findUnescapedK(pattern: string): number {
  let i = 0;
  while (i < pattern.length - 1) {
    if (pattern[i] === "\\") {
      if (pattern[i + 1] === "K") {
        // Check if the backslash itself is escaped by counting preceding backslashes
        let backslashCount = 0;
        let j = i - 1;
        while (j >= 0 && pattern[j] === "\\") {
          backslashCount++;
          j--;
        }
        // If even number of preceding backslashes, this \K is not escaped
        if (backslashCount % 2 === 0) {
          return i;
        }
      }
      // Skip the escaped character
      i += 2;
    } else {
      i++;
    }
  }
  return -1;
}

/**
 * Count the number of capturing groups in a regex pattern.
 * Excludes non-capturing groups (?:...), lookahead (?=...), (?!...),
 * lookbehind (?<=...), (?<!...), and named groups (?<name>...) which we count.
 */
function countCapturingGroups(pattern: string): number {
  let count = 0;
  let i = 0;

  while (i < pattern.length) {
    if (pattern[i] === "\\") {
      // Skip escaped character
      i += 2;
      continue;
    }

    if (pattern[i] === "[") {
      // Skip character class
      i++;
      while (i < pattern.length && pattern[i] !== "]") {
        if (pattern[i] === "\\") i++;
        i++;
      }
      i++; // Skip ]
      continue;
    }

    if (pattern[i] === "(") {
      if (i + 1 < pattern.length && pattern[i + 1] === "?") {
        // Check what kind of group
        if (i + 2 < pattern.length) {
          const nextChar = pattern[i + 2];
          if (nextChar === ":" || nextChar === "=" || nextChar === "!") {
            // Non-capturing or lookahead - don't count
            i++;
            continue;
          }
          if (nextChar === "<") {
            // Could be lookbehind (?<= or (?<! or named group (?<name>
            if (i + 3 < pattern.length) {
              const afterLt = pattern[i + 3];
              if (afterLt === "=" || afterLt === "!") {
                // Lookbehind - don't count
                i++;
                continue;
              }
              // Named group - count it
              count++;
              i++;
              continue;
            }
          }
        }
      } else {
        // Regular capturing group
        count++;
      }
    }
    i++;
  }

  return count;
}

/**
 * Convert replacement string syntax to JavaScript's String.replace format
 *
 * Conversions:
 * - $0 and ${0} -> $& (full match)
 * - $name -> $<name> (named capture groups)
 * - ${name} -> $<name> (braced named capture groups)
 * - Preserves $1, $2, etc. for numbered groups
 */
export function convertReplacement(replacement: string): string {
  // First, convert $0 and ${0} to $& (use $$& to produce literal $& in output)
  let result = replacement.replace(/\$\{0\}|\$0(?![0-9])/g, "$$&");

  // Convert ${name} to $<name> for non-numeric names
  result = result.replace(/\$\{([^0-9}][^}]*)\}/g, "$$<$1>");

  // Convert $name to $<name> for non-numeric names (not followed by > which would already be converted)
  // Match $name where name starts with letter or underscore and contains word chars
  result = result.replace(/\$([a-zA-Z_][a-zA-Z0-9_]*)(?![>0-9])/g, "$$<$1>");

  return result;
}
