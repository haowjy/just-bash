import type { ExecResult } from "../../types.js";
import { unknownOption } from "../help.js";

export interface SedOptions {
  /** -e scripts and -f files, in the order given */
  scripts: Array<{ text: string } | { file: string }>;
  silent: boolean;
  extendedRegex: boolean;
  /** Treat each input file on its own (-s), as -i always does */
  separate: boolean;
  inPlace: boolean;
  /** What -i adds to the name of the backup, or puts in it for each * */
  backupSuffix: string;
  files: string[];
}

const LONG_OPTIONS: ReadonlyMap<string, string> = new Map([
  ["quiet", "n"],
  ["silent", "n"],
  ["expression", "e"],
  ["file", "f"],
  ["in-place", "i"],
  ["regexp-extended", "E"],
  ["separate", "s"],
  ["unbuffered", "u"],
]);

function missingArgument(option: string): ExecResult {
  const stderr = option.startsWith("--")
    ? `sed: option '${option}' requires an argument\n`
    : `sed: option requires an argument -- '${option}'\n`;
  return { stdout: "", stderr, exitCode: 1 };
}

export function parseSedOptions(
  args: string[],
): { options: SedOptions } | { error: ExecResult } {
  const options: SedOptions = {
    scripts: [],
    silent: false,
    extendedRegex: false,
    separate: false,
    inPlace: false,
    backupSuffix: "",
    files: [],
  };
  // Takes one option with the value attached to it, or its next argument
  const apply = (letter: string, value: string | undefined): void => {
    if (letter === "n") options.silent = true;
    else if (letter === "E" || letter === "r") options.extendedRegex = true;
    else if (letter === "s") options.separate = true;
    else if (letter === "e") options.scripts.push({ text: value ?? "" });
    else if (letter === "f") options.scripts.push({ file: value ?? "" });
    else if (letter === "i") {
      options.inPlace = true;
      options.backupSuffix = value ?? "";
    }
    // u: output is never held back here
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") {
      options.files.push(...args.slice(i + 1));
      break;
    }
    if (arg === "-" || !arg.startsWith("-")) {
      options.files.push(arg);
      continue;
    }
    if (arg.startsWith("--")) {
      const equals = arg.indexOf("=");
      const name = equals === -1 ? arg.slice(2) : arg.slice(2, equals);
      let value = equals === -1 ? undefined : arg.slice(equals + 1);
      const letter = LONG_OPTIONS.get(name);
      if (!letter || (value !== undefined && !"efi".includes(letter))) {
        return { error: unknownOption("sed", arg) };
      }
      if (value === undefined && "ef".includes(letter)) {
        if (++i >= args.length) return { error: missingArgument(arg) };
        value = args[i];
      }
      apply(letter, value);
      continue;
    }
    for (let j = 1; j < arg.length; j++) {
      const letter = arg[j];
      if (!"nErsuefi".includes(letter)) {
        return { error: unknownOption("sed", `-${letter}`) };
      }
      if (!"efi".includes(letter)) {
        apply(letter, undefined);
        continue;
      }
      // The rest of the argument is the value
      let value = arg.slice(j + 1);
      if (value === "" && letter !== "i") {
        if (++i >= args.length) return { error: missingArgument(letter) };
        value = args[i];
      }
      apply(letter, value);
      break;
    }
  }

  if (options.scripts.length === 0 && options.files.length > 0) {
    options.scripts.push({ text: options.files.splice(0, 1)[0] });
  }
  return { options };
}
