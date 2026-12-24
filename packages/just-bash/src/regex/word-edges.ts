/**
 * Where a word starts and ends, for \< \> and whole-word matching.
 *
 * \b alone matches at both ends of a word. The look at one character before is
 * what RE2JS supports in linear time; it has no lookahead.
 */

const AFTER_WORD = "(?<=\\w)";
const NOT_AFTER_WORD = "(?<!\\w)";

/** Always starts and ends with a word character, whatever it matches between. */
const PLAIN_WORDS = /^\w(?![*?])(?:[^()[\]{}\\]*\w)?$/;

/** \< in GNU tools: between something that is not in a word and a word. */
export const WORD_START: string = `\\b${NOT_AFTER_WORD}`;

/** \> in GNU tools: between a word and something that is not in a word. */
export const WORD_END: string = `\\b${AFTER_WORD}`;

/**
 * Match `pattern` only where no word character touches it, as grep -w does. The
 * match itself may start or end with something else than a word character.
 */
export function wholeWords(pattern: string): string {
  // Next to a word character \b asks the same and costs much less
  if (pattern.split("|").every((word) => PLAIN_WORDS.test(word))) {
    return `\\b(?:${pattern})\\b`;
  }
  return `${NOT_AFTER_WORD}(?:${pattern})(?:${WORD_END}|\\B${NOT_AFTER_WORD})`;
}

/** Whether a pattern looks behind, and only in the ways above. */
export function looksBehindOnlyForWords(pattern: string): boolean {
  const rest = pattern
    .replaceAll(AFTER_WORD, "")
    .replaceAll(NOT_AFTER_WORD, "");
  return rest !== pattern && !/\(\?<[=!]/.test(rest);
}
