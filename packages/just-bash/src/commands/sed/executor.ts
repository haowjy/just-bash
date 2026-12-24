// Executor for sed commands

import { rethrowFatalExecutionError } from "../../fatal-execution-error.js";
import { ExecutionLimitError } from "../../interpreter/errors.js";
import { createUserRegex } from "../../regex/index.js";
import { createStringBuilder } from "../../utils/string-builder.js";
import { breToEre, escapeForList, normalizeForJs } from "./sed-regex.js";
import type {
  AddressRange,
  BranchCommand,
  BranchOnNoSubstCommand,
  BranchOnSubstCommand,
  GroupCommand,
  SedAddress,
  SedCommand,
  SedExecutionLimits,
  SedState,
  StepAddress,
  SubstituteCommand,
  TransliterateCommand,
} from "./types.js";

export const DEFAULT_MAX_ITERATIONS = 10000;

export function createInitialState(
  content: string,
  options: {
    silent: boolean;
    filename?: string;
    coverage?: SedState["coverage"];
  },
): SedState {
  const lines = content.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return {
    lines,
    inputEndsWithNewline: content.endsWith("\n"),
    lineNumber: 0,
    totalLines: lines.length,
    currentFilename: options.filename,
    silent: options.silent,
    patternSpace: "",
    holdSpace: "",
    patternHasNewline: true,
    holdHasNewline: true,
    output: [],
    appendQueue: [],
    bufferedOutputChars: 0,
    pendingFileWrites: [],
    deleted: false,
    restartCycle: false,
    quit: false,
    substitutionMade: false,
    rangeStates: new Map(),
    coverage: options.coverage,
  };
}

/** Read the next input line into the pattern space. False when there is none. */
export function readNextLine(state: SedState): boolean {
  if (state.lineNumber >= state.totalLines) return false;
  flushAppendQueue(state);
  state.patternSpace = state.lines[state.lineNumber];
  state.lineNumber++;
  state.patternHasNewline =
    state.inputEndsWithNewline || state.lineNumber < state.totalLines;
  state.substitutionMade = false;
  return true;
}

/**
 * Print the pattern space unless told not to, then what a, r and R queued. When
 * D restarts the cycle, both wait.
 */
export function endCycle(state: SedState, limits?: SedExecutionLimits): void {
  state.branchRequest = undefined;
  if (state.restartCycle) return;
  if (!state.silent && !state.deleted) printPatternSpace(state, limits);
  state.deleted = false;
  flushAppendQueue(state);
}

function flushAppendQueue(state: SedState): void {
  if (state.appendQueue.length === 0) return;
  state.output.push(...state.appendQueue);
  state.appendQueue = [];
}

function isStepAddress(address: SedAddress): address is StepAddress {
  return typeof address === "object" && "first" in address && "step" in address;
}

function isRelativeOffset(
  address: SedAddress,
): address is import("./types.js").RelativeOffset {
  return typeof address === "object" && "offset" in address;
}

function matchesAddress(
  address: SedAddress,
  lineNum: number,
  totalLines: number,
  line: string,
  state?: SedState,
): boolean {
  if (address === "$") {
    return lineNum === totalLines;
  }
  if (typeof address === "number") {
    return lineNum === address;
  }
  // Step address: first~step (e.g., 0~2 matches lines 0, 2, 4, ...)
  if (isStepAddress(address)) {
    const { first, step } = address;
    if (step === 0) return lineNum === first;
    return (lineNum - first) % step === 0 && lineNum >= first;
  }
  if (typeof address === "object" && "pattern" in address) {
    try {
      // Handle empty pattern (reuse last pattern)
      let rawPattern = address.pattern;
      if (rawPattern === "" && state?.lastPattern) {
        rawPattern = state.lastPattern;
      } else if (rawPattern !== "" && state) {
        // Track this pattern for future empty regex reuse
        state.lastPattern = rawPattern;
      }
      // Convert BRE to ERE for JavaScript regex compatibility
      // Then normalize for JavaScript (e.g., {,n} → {0,n})
      const pattern = normalizeForJs(breToEre(rawPattern));
      const regex = createUserRegex(pattern);
      return regex.test(line);
    } catch (error) {
      rethrowFatalExecutionError(error);
      return false;
    }
  }
  return false;
}

/**
 * Serialize an address range to a string for use as a map key.
 */
function serializeRange(range: AddressRange): string {
  const serializeAddr = (addr: SedAddress | undefined): string => {
    if (addr === undefined) return "undefined";
    if (addr === "$") return "$";
    if (typeof addr === "number") return String(addr);
    if ("pattern" in addr) return `/${addr.pattern}/`;
    if ("first" in addr) return `${addr.first}~${addr.step}`;
    return "unknown";
  };
  return `${serializeAddr(range.start)},${serializeAddr(range.end)}`;
}

function isInRangeInternal(
  range: AddressRange | undefined,
  lineNum: number,
  totalLines: number,
  line: string,
  rangeStates?: Map<string, import("./types.js").RangeState>,
  state?: SedState,
): boolean {
  if (!range || (!range.start && !range.end)) {
    return true; // No address means match all lines
  }

  const start = range.start;
  const end = range.end;

  if (start !== undefined && end === undefined) {
    // Single address
    return matchesAddress(start, lineNum, totalLines, line, state);
  }

  if (start !== undefined && end !== undefined) {
    // Address range - needs state tracking for pattern addresses
    const hasPatternStart = typeof start === "object" && "pattern" in start;
    const hasPatternEnd = typeof end === "object" && "pattern" in end;
    const hasRelativeEnd = isRelativeOffset(end);

    // Handle relative offset end address (GNU extension: /pattern/,+N)
    if (hasRelativeEnd && rangeStates) {
      const rangeKey = serializeRange(range);
      let rangeState = rangeStates.get(rangeKey);

      if (!rangeState) {
        rangeState = { active: false };
        rangeStates.set(rangeKey, rangeState);
      }

      if (!rangeState.active) {
        // Not in range yet - check if start matches
        // For relative offset ranges, allow restarting (don't check completed)
        const startMatches = matchesAddress(
          start,
          lineNum,
          totalLines,
          line,
          state,
        );

        if (startMatches) {
          rangeState.active = true;
          rangeState.startLine = lineNum;
          rangeStates.set(rangeKey, rangeState);

          // Check if offset is 0 (match only the start line)
          if (end.offset === 0) {
            rangeState.active = false;
            rangeStates.set(rangeKey, rangeState);
          }
          return true;
        }
        return false;
      } else {
        // Already in range - check if we've matched enough lines
        const startLine = rangeState.startLine || lineNum;
        if (lineNum >= startLine + end.offset) {
          // This is the last line in the range
          rangeState.active = false;
          rangeStates.set(rangeKey, rangeState);
        }
        return true;
      }
    }

    // If both are numeric, check for backward range (need state tracking)
    if (!hasPatternStart && !hasPatternEnd && !hasRelativeEnd) {
      const startNum =
        typeof start === "number" ? start : start === "$" ? totalLines : 1;
      const endNum =
        typeof end === "number" ? end : end === "$" ? totalLines : totalLines;

      // For forward ranges (start <= end), use simple check
      if (startNum <= endNum) {
        return lineNum >= startNum && lineNum <= endNum;
      }

      // For backward ranges (start > end), use state tracking
      // GNU sed behavior: match only when start is first reached/passed
      if (rangeStates) {
        const rangeKey = serializeRange(range);
        let rangeState = rangeStates.get(rangeKey);

        if (!rangeState) {
          rangeState = { active: false };
          rangeStates.set(rangeKey, rangeState);
        }

        if (!rangeState.completed) {
          if (lineNum >= startNum) {
            rangeState.completed = true;
            rangeStates.set(rangeKey, rangeState);
            return true;
          }
        }
        return false;
      }

      // Fallback: no state tracking available, can't handle backward range
      return false;
    }

    // For pattern ranges, use state tracking
    if (rangeStates) {
      const rangeKey = serializeRange(range);
      let rangeState = rangeStates.get(rangeKey);

      if (!rangeState) {
        rangeState = { active: false };
        rangeStates.set(rangeKey, rangeState);
      }

      if (!rangeState.active) {
        // Not in range yet - check if start matches
        // For numeric start addresses, GNU sed activates the range if lineNum >= start
        // (this handles the case where line N was deleted before this command was reached)
        // But don't reactivate if the range was already completed
        if (rangeState.completed) {
          return false;
        }

        let startMatches = false;
        if (typeof start === "number") {
          startMatches = lineNum >= start;
        } else {
          startMatches = matchesAddress(
            start,
            lineNum,
            totalLines,
            line,
            state,
          );
        }

        if (startMatches) {
          rangeState.active = true;
          rangeState.startLine = lineNum;
          rangeStates.set(rangeKey, rangeState);

          // Check if end also matches on the same line
          if (matchesAddress(end, lineNum, totalLines, line, state)) {
            rangeState.active = false;
            // Mark as completed for numeric start ranges
            if (typeof start === "number") {
              rangeState.completed = true;
            }
            rangeStates.set(rangeKey, rangeState);
          }
          return true;
        }
        return false;
      } else {
        // Already in range - check if end matches
        if (matchesAddress(end, lineNum, totalLines, line, state)) {
          rangeState.active = false;
          // Mark as completed for numeric start ranges
          if (typeof start === "number") {
            rangeState.completed = true;
          }
          rangeStates.set(rangeKey, rangeState);
        }
        return true;
      }
    }

    // Fallback for no range state tracking (shouldn't happen)
    const startMatches = matchesAddress(
      start,
      lineNum,
      totalLines,
      line,
      state,
    );
    return startMatches;
  }

  return true;
}

function isInRange(
  range: AddressRange | undefined,
  lineNum: number,
  totalLines: number,
  line: string,
  rangeStates?: Map<string, import("./types.js").RangeState>,
  state?: SedState,
): boolean {
  const result = isInRangeInternal(
    range,
    lineNum,
    totalLines,
    line,
    rangeStates,
    state,
  );

  // Handle negation modifier
  if (range?.negated) {
    return !result;
  }

  return result;
}

/**
 * Custom global replacement function that handles zero-length matches correctly.
 * POSIX sed behavior:
 * 1. After a zero-length match: replace, then advance by 1 char, output that char
 * 2. After a non-zero-length match: if next position would be a zero-length match, skip it
 */
function globalReplace(
  input: string,
  regex: import("../../regex/index.js").UserRegex,
  _replacement: string,
  replaceFn: (match: string, groups: string[], maxBytes: number) => string,
  maxLen: number,
): string {
  const result = createStringBuilder();
  let totalLen = 0;
  const appendChecked = (chunk: string): void => {
    if (maxLen > 0 && chunk.length > maxLen - totalLen) {
      throw new ExecutionLimitError(
        `sed: pattern space size limit exceeded (${maxLen} bytes)`,
        "string_length",
      );
    }
    totalLen += chunk.length;
    result.append(chunk);
  };
  let pos = 0;
  let skipZeroLengthAtNextPos = false;

  while (pos <= input.length) {
    // Reset lastIndex to current position
    regex.lastIndex = pos;

    const match = regex.exec(input);

    // No match found at or after current position
    if (!match) {
      // Output remaining characters
      appendChecked(input.slice(pos));
      break;
    }

    // Match found, but not at current position
    if (match.index !== pos) {
      // Output characters up to the match
      appendChecked(input.slice(pos, match.index));
      pos = match.index;
      skipZeroLengthAtNextPos = false;
      // Process the match we already found instead of searching again at the
      // same position. This matters for sparse matches and allocating engines.
    }

    // Match found at current position
    const matchedText = match[0];
    const groups = match.slice(1);

    // After a non-zero match, skip zero-length matches at the boundary
    if (skipZeroLengthAtNextPos && matchedText.length === 0) {
      // Skip this zero-length match, output the character, advance
      if (pos < input.length) {
        appendChecked(input[pos]);
        pos++;
      } else {
        break;
      }
      skipZeroLengthAtNextPos = false;
      continue;
    }

    // Apply replacement within remaining length budget
    const remaining = maxLen > 0 ? Math.max(0, maxLen - totalLen) : -1;
    appendChecked(replaceFn(matchedText, groups, remaining));
    skipZeroLengthAtNextPos = false;

    if (matchedText.length === 0) {
      // Zero-length match: advance by 1 char, output that char
      if (pos < input.length) {
        appendChecked(input[pos]);
        pos++;
      } else {
        break; // At end of string
      }
    } else {
      // Non-zero-length match: advance by match length
      // Set flag to skip zero-length match at next position
      pos += matchedText.length;
      skipZeroLengthAtNextPos = true;
    }
  }

  return result.finish();
}

function processReplacement(
  replacement: string,
  match: string,
  groups: string[],
  maxLen = -1,
  limitLabelLen?: number,
): string {
  const result = createStringBuilder();
  let totalLen = 0;
  const appendPart = (part: string): void => {
    if (maxLen >= 0 && part.length > maxLen - totalLen) {
      throw new ExecutionLimitError(
        `sed: pattern space size limit exceeded (${limitLabelLen ?? maxLen} bytes)`,
        "string_length",
      );
    }
    totalLen += part.length;
    result.append(part);
  };
  let i = 0;

  while (i < replacement.length) {
    if (replacement[i] === "\\") {
      if (i + 1 < replacement.length) {
        const next = replacement[i + 1];
        if (next === "&") {
          appendPart("&");
          i += 2;
          continue;
        }
        if (next === "n") {
          appendPart("\n");
          i += 2;
          continue;
        }
        if (next === "t") {
          appendPart("\t");
          i += 2;
          continue;
        }
        if (next === "r") {
          appendPart("\r");
          i += 2;
          continue;
        }
        // Back-references \0 through \9
        // \0 is the entire match (same as &)
        const digit = parseInt(next, 10);
        if (digit === 0) {
          appendPart(match);
          i += 2;
          continue;
        }
        if (digit >= 1 && digit <= 9) {
          appendPart(groups[digit - 1] || "");
          i += 2;
          continue;
        }
        // Other escaped characters
        appendPart(next);
        i += 2;
        continue;
      }
    }

    if (replacement[i] === "&") {
      appendPart(match);
      i++;
      continue;
    }

    appendPart(replacement[i]);
    i++;
  }

  return result.finish();
}

function checkSpaceSize(
  space: string,
  maxLen: number,
  spaceName: string,
): void {
  if (maxLen > 0 && space.length > maxLen) {
    throw new ExecutionLimitError(
      `sed: ${spaceName} size limit exceeded (${maxLen} bytes)`,
      "string_length",
    );
  }
}

function recordBufferedOutput(
  state: SedState,
  text: string,
  limits?: SedExecutionLimits,
): void {
  const maxLen = limits?.maxStringLength ?? 0;
  if (maxLen <= 0) return;
  const next = state.bufferedOutputChars + text.length + 1;
  if (next > maxLen) {
    throw new ExecutionLimitError(
      `sed: output size limit exceeded (${maxLen} bytes)`,
      "string_length",
    );
  }
  state.bufferedOutputChars = next;
}

function printLine(
  state: SedState,
  line: string,
  limits?: SedExecutionLimits,
  open = false,
): void {
  recordBufferedOutput(state, line, limits);
  state.output.push({ text: open ? line : `${line}\n`, open });
}

function printPatternSpace(state: SedState, limits?: SedExecutionLimits): void {
  printLine(state, state.patternSpace, limits, !state.patternHasNewline);
}

/** What P and W write: the pattern space up to its first newline. */
function firstLineOf(state: SedState): { text: string; open: boolean } {
  const { patternSpace, patternHasNewline } = state;
  const newlineIdx = patternSpace.indexOf("\n");
  return newlineIdx === -1
    ? { text: patternSpace, open: !patternHasNewline }
    : { text: patternSpace.slice(0, newlineIdx), open: false };
}

function executeCommand(
  cmd: SedCommand,
  state: SedState,
  limits?: SedExecutionLimits,
): void {
  const { lineNumber, totalLines, patternSpace } = state;

  // Labels don't have addresses and are handled separately
  if (cmd.type === "label") {
    state.coverage?.hit(`sed:cmd:${cmd.type}`);
    return;
  }

  // Check if command applies to current line
  if (
    !isInRange(
      cmd.address,
      lineNumber,
      totalLines,
      patternSpace,
      state.rangeStates,
      state,
    )
  ) {
    return;
  }

  state.coverage?.hit(`sed:cmd:${cmd.type}`);
  switch (cmd.type) {
    case "substitute": {
      const subCmd = cmd as SubstituteCommand;
      let flags = "";
      if (subCmd.global) flags += "g";
      if (subCmd.ignoreCase) flags += "i";

      // Handle empty pattern (reuse last pattern)
      let rawPattern = subCmd.pattern;
      if (rawPattern === "" && state.lastPattern) {
        rawPattern = state.lastPattern;
      } else if (rawPattern !== "") {
        // Track this pattern for future empty regex reuse
        state.lastPattern = rawPattern;
      }

      // Convert BRE to ERE if not using extended regex mode
      // BRE: +, ?, |, (, ) are literal; \+, \?, \|, \(, \) are special
      // ERE (JavaScript): +, ?, |, (, ) are special
      // Then normalize for JavaScript (e.g., {,n} → {0,n})
      const pattern = normalizeForJs(
        subCmd.extendedRegex ? rawPattern : breToEre(rawPattern),
      );

      try {
        const regex = createUserRegex(pattern, flags);

        // Check if pattern matches FIRST - for t/T command tracking
        // t should branch if substitution matched, even if replacement is same as original
        const hasMatch = regex.test(state.patternSpace);
        // Reset lastIndex after test() for global regex
        regex.lastIndex = 0;

        if (hasMatch) {
          // Mark substitution as successful BEFORE replacement (for t/T commands)
          state.substitutionMade = true;

          const maxLen = limits?.maxStringLength ?? 0;
          const replaceLimit = maxLen > 0 ? maxLen : -1;

          // Handle Nth occurrence
          if (
            subCmd.nthOccurrence &&
            subCmd.nthOccurrence > 0 &&
            !subCmd.global
          ) {
            let count = 0;
            const nth = subCmd.nthOccurrence;
            const nthRegex = createUserRegex(
              pattern,
              `g${subCmd.ignoreCase ? "i" : ""}`,
            );
            state.patternSpace = nthRegex.replace(
              state.patternSpace,
              (match, ...args) => {
                count++;
                if (count === nth) {
                  const groups = args.slice(0, -2) as string[];
                  return processReplacement(
                    subCmd.replacement,
                    match,
                    groups,
                    replaceLimit,
                    maxLen,
                  );
                }
                return match;
              },
            );
          } else if (subCmd.global) {
            // Use custom global replace for POSIX-compliant zero-length match handling
            // The match check used the same flags and lastIndex was reset.
            // Reuse its matcher instead of allocating another one per line.
            state.patternSpace = globalReplace(
              state.patternSpace,
              regex,
              subCmd.replacement,
              (match, groups, remaining) =>
                processReplacement(
                  subCmd.replacement,
                  match,
                  groups,
                  remaining,
                  maxLen,
                ),
              maxLen,
            );
          } else {
            state.patternSpace = regex.replace(
              state.patternSpace,
              (match, ...args) => {
                // Extract captured groups (all args before the last two which are offset and string)
                const groups = args.slice(0, -2) as string[];
                return processReplacement(
                  subCmd.replacement,
                  match,
                  groups,
                  replaceLimit,
                  maxLen,
                );
              },
            );
          }

          checkSpaceSize(state.patternSpace, maxLen, "pattern space");

          if (subCmd.printOnMatch) {
            // p flag - immediately print pattern space after substitution
            printPatternSpace(state, limits);
          }
        }
      } catch (error) {
        rethrowFatalExecutionError(error);
        // Invalid regex, skip
      }
      break;
    }

    case "print":
      // p - immediately print pattern space
      printPatternSpace(state, limits);
      break;

    case "printFirstLine": {
      // P - print up to first newline
      const { text, open } = firstLineOf(state);
      printLine(state, text, limits, open);
      break;
    }

    case "delete":
      state.deleted = true;
      break;

    case "deleteFirstLine": {
      // D - delete up to first newline, restart cycle if more content
      const newlineIdx = state.patternSpace.indexOf("\n");
      if (newlineIdx !== -1) {
        state.patternSpace = state.patternSpace.slice(newlineIdx + 1);
        // Restart the cycle from the beginning with remaining content
        state.restartCycle = true;
      } else {
        state.deleted = true;
      }
      break;
    }

    case "zap":
      // z - empty pattern space (GNU extension)
      state.patternSpace = "";
      break;

    case "append":
      recordBufferedOutput(state, cmd.text, limits);
      state.appendQueue.push({ text: `${cmd.text}\n` });
      break;

    case "insert":
      printLine(state, cmd.text, limits);
      break;

    case "change":
      printLine(state, cmd.text, limits);
      state.deleted = true;
      break;

    case "hold":
      // h - Copy pattern space to hold space
      state.holdSpace = state.patternSpace;
      state.holdHasNewline = state.patternHasNewline;
      break;

    case "holdAppend":
      // H - Append a newline and the pattern space to hold space
      state.holdSpace += `\n${state.patternSpace}`;
      state.holdHasNewline = state.patternHasNewline;
      checkSpaceSize(
        state.holdSpace,
        limits?.maxStringLength ?? 0,
        "hold space",
      );
      break;

    case "get":
      // g - Copy hold space to pattern space
      state.patternSpace = state.holdSpace;
      state.patternHasNewline = state.holdHasNewline;
      break;

    case "getAppend":
      // G - Append hold space to pattern space (with newline)
      state.patternSpace += `\n${state.holdSpace}`;
      state.patternHasNewline = state.holdHasNewline;
      checkSpaceSize(
        state.patternSpace,
        limits?.maxStringLength ?? 0,
        "pattern space",
      );
      break;

    case "exchange": {
      // x - Exchange pattern and hold spaces
      const { patternSpace, patternHasNewline } = state;
      state.patternSpace = state.holdSpace;
      state.patternHasNewline = state.holdHasNewline;
      state.holdSpace = patternSpace;
      state.holdHasNewline = patternHasNewline;
      break;
    }

    case "quit":
      if (!state.silent) {
        // Unlike the end of the input, q ends a last line without a newline
        state.patternHasNewline = true;
        printPatternSpace(state, limits);
      }
      state.deleted = true;
      state.quit = true;
      state.exitCode = cmd.exitCode;
      break;

    case "quitSilent":
      // Q - quit without printing pattern space or queued text
      state.appendQueue = [];
      state.deleted = true;
      state.quit = true;
      state.exitCode = cmd.exitCode;
      break;

    case "list":
      // l - list pattern space with escapes
      printLine(state, escapeForList(state.patternSpace), limits);
      break;

    case "printFilename":
      // F - print current filename
      if (state.currentFilename) {
        printLine(state, state.currentFilename, limits);
      }
      break;

    case "version": {
      // v - version check
      // We claim to be GNU sed 4.8
      const OUR_VERSION = [4, 8, 0];

      if (cmd.minVersion) {
        // Parse version string (e.g., "4.5.3" or "4.5")
        const parts = cmd.minVersion.split(".");
        const requestedVersion: number[] = [];
        let parseError = false;

        for (const part of parts) {
          const num = parseInt(part, 10);
          if (Number.isNaN(num) || num < 0) {
            // Invalid version format
            state.quit = true;
            state.exitCode = 1;
            state.errorMessage = `sed: invalid version string: ${cmd.minVersion}`;
            parseError = true;
            break;
          }
          requestedVersion.push(num);
        }

        if (!parseError) {
          // Pad to 3 parts for comparison
          while (requestedVersion.length < 3) {
            requestedVersion.push(0);
          }

          // Compare versions
          for (let i = 0; i < 3; i++) {
            if (requestedVersion[i] > OUR_VERSION[i]) {
              // Requested version is newer than ours
              state.quit = true;
              state.exitCode = 1;
              state.errorMessage = `sed: this is not GNU sed version ${cmd.minVersion}`;
              break;
            }
            if (requestedVersion[i] < OUR_VERSION[i]) {
              // Our version is newer, we're good
              break;
            }
          }
        }
      }
      break;
    }

    case "readFile":
      // r - print a file after the current line
      state.appendQueue.push({ file: cmd.filename, firstLine: false });
      break;

    case "readFileLine":
      // R - print the next line of a file after the current line
      state.appendQueue.push({ file: cmd.filename, firstLine: true });
      break;

    case "writeFile":
      // w - queue file write (deferred execution)
      state.pendingFileWrites.push({
        filename: cmd.filename,
        text: state.patternSpace,
        open: !state.patternHasNewline,
      });
      break;

    case "writeFirstLine":
      // W - queue first line file write (deferred execution)
      state.pendingFileWrites.push({
        filename: cmd.filename,
        ...firstLineOf(state),
      });
      break;

    case "execute":
      // SECURITY: sed 'e' command (execute shell command) is intentionally
      // blocked in sandboxed environment. Same rationale as AWK system().
      state.errorMessage =
        "sed: e command (shell execution) is not supported in sandboxed environment";
      state.quit = true;
      break;

    case "transliterate":
      // y/source/dest/ - Transliterate characters
      state.patternSpace = executeTransliterate(
        state.patternSpace,
        cmd as TransliterateCommand,
      );
      break;

    case "lineNumber":
      // = - Print line number
      printLine(state, String(state.lineNumber), limits);
      break;

    case "next":
    case "nextAppend":
      // n, N - Will be handled in executeCommands
      break;

    case "branch":
      // b [label] - Will be handled in executeCommands
      break;

    case "branchOnSubst":
      // t [label] - Will be handled in executeCommands
      break;

    case "branchOnNoSubst":
      // T [label] - Will be handled in executeCommands
      break;

    case "group":
      // Grouped commands - will be handled in executeCommands
      break;
  }
}

function executeTransliterate(
  input: string,
  cmd: TransliterateCommand,
): string {
  let result = "";
  for (const ch of input) {
    result += cmd.map.get(ch) ?? ch;
  }
  return result;
}

export function executeCommands(
  commands: SedCommand[],
  state: SedState,
  limits?: SedExecutionLimits,
): void {
  // Build label index for branching
  const labelIndex = new Map<string, number>();
  for (let i = 0; i < commands.length; i++) {
    const cmd = commands[i];
    if (cmd.type === "label") {
      labelIndex.set(cmd.name, i);
    }
  }

  const maxIterations = limits?.maxIterations ?? DEFAULT_MAX_ITERATIONS;
  let totalIterations = 0;

  let i = 0;
  while (i < commands.length) {
    totalIterations++;
    if (totalIterations > maxIterations) {
      throw new ExecutionLimitError(
        `sed: command execution exceeded maximum iterations (${maxIterations})`,
        "iterations",
      );
    }

    if (state.deleted || state.quit || state.restartCycle) break;

    const cmd = commands[i];

    // Handle n command specially - it needs to print and read next line inline
    if (cmd.type === "next") {
      if (
        isInRange(
          cmd.address,
          state.lineNumber,
          state.totalLines,
          state.patternSpace,
          state.rangeStates,
          state,
        )
      ) {
        state.coverage?.hit("sed:cmd:next");
        if (state.lineNumber >= state.totalLines) {
          // No next line: end here, and the end of the cycle prints
          state.quit = true;
          break;
        }
        if (!state.silent) printPatternSpace(state, limits);
        readNextLine(state);
      }
      i++;
      continue;
    }

    // Handle N command specially - it needs to append next line inline
    if (cmd.type === "nextAppend") {
      if (
        isInRange(
          cmd.address,
          state.lineNumber,
          state.totalLines,
          state.patternSpace,
          state.rangeStates,
          state,
        )
      ) {
        state.coverage?.hit("sed:cmd:nextAppend");
        const previous = state.patternSpace;
        if (!readNextLine(state)) {
          // No next line: end here, and the end of the cycle prints (GNU)
          state.quit = true;
          break;
        }
        state.patternSpace = `${previous}\n${state.patternSpace}`;
        checkSpaceSize(
          state.patternSpace,
          limits?.maxStringLength ?? 0,
          "pattern space",
        );
      }
      i++;
      continue;
    }

    // Handle branching commands specially
    if (cmd.type === "branch") {
      const branchCmd = cmd as BranchCommand;
      // Check if address matches
      if (
        isInRange(
          branchCmd.address,
          state.lineNumber,
          state.totalLines,
          state.patternSpace,
          state.rangeStates,
          state,
        )
      ) {
        state.coverage?.hit("sed:cmd:branch");
        if (branchCmd.label) {
          const target = labelIndex.get(branchCmd.label);
          if (target !== undefined) {
            i = target;
            continue;
          }
          // Label not found in current scope - request outer scope to handle it
          state.branchRequest = branchCmd.label;
          break;
        }
        // Branch without label means jump to end, also out of a group
        state.branchRequest = "";
        break;
      }
      i++;
      continue;
    }

    if (cmd.type === "branchOnSubst") {
      const branchCmd = cmd as BranchOnSubstCommand;
      // Check if address matches
      if (
        isInRange(
          branchCmd.address,
          state.lineNumber,
          state.totalLines,
          state.patternSpace,
          state.rangeStates,
          state,
        )
      ) {
        state.coverage?.hit("sed:cmd:branchOnSubst");
        if (state.substitutionMade) {
          state.substitutionMade = false; // Reset flag
          if (branchCmd.label) {
            const target = labelIndex.get(branchCmd.label);
            if (target !== undefined) {
              i = target;
              continue;
            }
            // Label not found in current scope - request outer scope to handle it
            state.branchRequest = branchCmd.label;
            break;
          }
          // Branch without label means jump to end, also out of a group
          state.branchRequest = "";
          break;
        }
      }
      i++;
      continue;
    }

    // T - branch if NO substitution made (since last line read)
    if (cmd.type === "branchOnNoSubst") {
      const branchCmd = cmd as BranchOnNoSubstCommand;
      // Check if address matches
      if (
        isInRange(
          branchCmd.address,
          state.lineNumber,
          state.totalLines,
          state.patternSpace,
          state.rangeStates,
          state,
        )
      ) {
        state.coverage?.hit("sed:cmd:branchOnNoSubst");
        if (!state.substitutionMade) {
          if (branchCmd.label) {
            const target = labelIndex.get(branchCmd.label);
            if (target !== undefined) {
              i = target;
              continue;
            }
            // Label not found in current scope - request outer scope to handle it
            state.branchRequest = branchCmd.label;
            break;
          }
          // Branch without label means jump to end, also out of a group
          state.branchRequest = "";
          break;
        }
      }
      i++;
      continue;
    }

    // Grouped commands - execute recursively
    if (cmd.type === "group") {
      const groupCmd = cmd as GroupCommand;
      if (
        isInRange(
          groupCmd.address,
          state.lineNumber,
          state.totalLines,
          state.patternSpace,
          state.rangeStates,
          state,
        )
      ) {
        state.coverage?.hit("sed:cmd:group");
        // Execute all commands in the group
        executeCommands(groupCmd.commands, state, limits);

        // Handle cross-group branch request from nested group
        if (state.branchRequest !== undefined) {
          const target = labelIndex.get(state.branchRequest);
          if (target !== undefined) {
            // Found the label in this scope - execute the branch
            state.branchRequest = undefined;
            i = target;
            continue;
          }
          // Label not found in this scope either - propagate up
          break;
        }
      }
      i++;
      continue;
    }

    executeCommand(cmd, state, limits);
    i++;
  }
}
