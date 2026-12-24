// Executor for sed commands

import { rethrowFatalExecutionError } from "../../fatal-execution-error.js";
import { ExecutionLimitError } from "../../interpreter/errors.js";
import { createStringBuilder } from "../../utils/string-builder.js";
import { CaseConverter } from "./escapes.js";
import { compileSedRegex, escapeForList } from "./sed-regex.js";
import type {
  AddressRange,
  BranchCommand,
  BranchOnNoSubstCommand,
  BranchOnSubstCommand,
  GroupCommand,
  ReplacementPart,
  SedAddress,
  SedCommand,
  SedExecutionLimits,
  SedInput,
  SedState,
  StepAddress,
  SubstituteCommand,
  TransliterateCommand,
} from "./types.js";

export const DEFAULT_MAX_ITERATIONS = 10000;

export function createInitialState(
  inputs: SedInput[],
  options: { silent: boolean; coverage?: SedState["coverage"] },
): SedState {
  let lines: string[] = [];
  let inputEndsWithNewline = true;
  const nameChanges = new Map<number, string>();
  for (const { name, text } of inputs) {
    if (text === "") continue;
    nameChanges.set(lines.length, name);
    const fileLines = text.split("\n");
    inputEndsWithNewline = fileLines[fileLines.length - 1] === "";
    if (inputEndsWithNewline) fileLines.pop();
    lines = lines.length === 0 ? fileLines : lines.concat(fileLines);
  }
  return {
    lines,
    nameChanges,
    inputEndsWithNewline,
    lineNumber: 0,
    totalLines: lines.length,
    currentFilename: "-",
    silent: options.silent,
    patternSpace: "",
    holdSpace: "",
    patternHasNewline: true,
    holdHasNewline: true,
    output: [],
    appendQueue: [],
    bufferedOutputChars: 0,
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
  state.currentFilename =
    state.nameChanges.get(state.lineNumber) ?? state.currentFilename;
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
      const regex = compileSedRegex(rawPattern);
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
 * Replace the `first`th match, and with `all` every later one too. Undefined
 * when there is no such match. An empty match right after another match does
 * not count (POSIX).
 */
function substitute(
  input: string,
  regex: import("../../regex/index.js").UserRegex,
  first: number,
  all: boolean,
  replaceFn: (match: string, groups: string[], maxBytes: number) => string,
  maxLen: number,
): string | undefined {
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

  let copied = 0; // Input that is in the result
  let searchFrom = 0;
  let lastEnd = -1;
  let count = 0;
  while (searchFrom <= input.length) {
    regex.lastIndex = searchFrom;
    const match = regex.exec(input);
    if (!match) break;

    const end = match.index + match[0].length;
    if (match[0] === "") {
      // Move on by a whole character, which can be two UTF-16 units
      searchFrom = end + ((input.codePointAt(end) ?? 0) > 0xffff ? 2 : 1);
      if (end === lastEnd) continue;
    } else {
      searchFrom = end;
    }
    lastEnd = end;
    count++;
    if (count < first) continue;

    appendChecked(input.slice(copied, match.index));
    const remaining = maxLen > 0 ? Math.max(0, maxLen - totalLen) : -1;
    appendChecked(replaceFn(match[0], match.slice(1), remaining));
    copied = end;
    if (!all) break;
  }

  if (count < first) return undefined;
  appendChecked(input.slice(copied));
  return result.finish();
}

function processReplacement(
  replacement: ReplacementPart[],
  match: string,
  groups: string[],
  maxLen = -1,
  limitLabelLen?: number,
): string {
  const result = createStringBuilder();
  const converter = new CaseConverter();
  let totalLen = 0;
  for (const part of replacement) {
    if ("caseChange" in part) {
      converter.change(part.caseChange);
      continue;
    }
    const source =
      "text" in part
        ? part.text
        : part.group === 0
          ? match
          : (groups[part.group - 1] ?? "");
    const text = converter.convert(source);
    if (maxLen >= 0 && text.length > maxLen - totalLen) {
      throw new ExecutionLimitError(
        `sed: pattern space size limit exceeded (${limitLabelLen ?? maxLen} bytes)`,
        "string_length",
      );
    }
    totalLen += text.length;
    result.append(text);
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

function writeLine(
  state: SedState,
  to: string,
  line: string,
  open: boolean,
): void {
  state.output.push({ text: open ? line : `${line}\n`, open, to });
}

function writePatternSpace(state: SedState, to: string): void {
  writeLine(state, to, state.patternSpace, !state.patternHasNewline);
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
      let flags = "g"; // To search from a position
      if (subCmd.ignoreCase) flags += "i";
      if (subCmd.multiline) flags += "m";

      // Handle empty pattern (reuse last pattern)
      let rawPattern = subCmd.pattern;
      if (rawPattern === "" && state.lastPattern) {
        rawPattern = state.lastPattern;
      } else if (rawPattern !== "") {
        // Track this pattern for future empty regex reuse
        state.lastPattern = rawPattern;
      }

      try {
        const regex = compileSedRegex(rawPattern, subCmd.extendedRegex, flags);

        const maxLen = limits?.maxStringLength ?? 0;
        const replaced = substitute(
          state.patternSpace,
          regex,
          subCmd.nthOccurrence ?? 1,
          subCmd.global,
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
        if (replaced === undefined) break;

        // For t and T: also when the replacement is the same text
        state.substitutionMade = true;
        state.patternSpace = replaced;
        if (subCmd.printOnMatch) printPatternSpace(state, limits);
        if (subCmd.writeFile !== undefined) {
          writePatternSpace(state, subCmd.writeFile);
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
      state.appendQueue.push({ text: cmd.text });
      break;

    case "insert":
      recordBufferedOutput(state, cmd.text, limits);
      state.output.push({ text: cmd.text });
      break;

    case "change":
      recordBufferedOutput(state, cmd.text, limits);
      state.output.push({ text: cmd.text });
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
      printLine(state, state.currentFilename, limits);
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
      // w - write the pattern space to a file
      writePatternSpace(state, cmd.filename);
      break;

    case "writeFirstLine": {
      // W - write the first line of the pattern space to a file
      const { text, open } = firstLineOf(state);
      writeLine(state, cmd.filename, text, open);
      break;
    }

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
          // No next line: go to the end of the script, which prints
          state.branchRequest = "";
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
          // No next line: go to the end of the script, which prints (GNU)
          state.branchRequest = "";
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
        state.substitutionMade = false; // Reset flag, as t does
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
