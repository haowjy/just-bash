import { decodeBytesToUtf8 } from "../../encoding.js";
import { rethrowFatalExecutionError } from "../../fatal-execution-error.js";
import { writeFileReplacingSymlink } from "../../fs/safe-write.js";
import { ExecutionLimitError } from "../../interpreter/errors.js";
import { awaitWithDefenseContext } from "../../security/defense-context.js";
import type { RuntimeCommandContext } from "../../types.js";
import type { SedCommand } from "./types.js";

/** Joins what sed prints, ending an open line only when more follows it. */
export class SedOutputText {
  text = "";
  private open = false;

  write(text: string, open = false): void {
    this.text += this.open ? `\n${text}` : text;
    this.open = open;
  }
}

function writtenFiles(commands: SedCommand[]): string[] {
  return commands.flatMap((command) => {
    switch (command.type) {
      case "group":
        return writtenFiles(command.commands);
      case "writeFile":
      case "writeFirstLine":
        return [command.filename];
      case "substitute":
        return command.writeFile === undefined ? [] : [command.writeFile];
      default:
        return [];
    }
  });
}

/**
 * What a script reads with `r` and `R` and writes with `w` and `W`. One per
 * run: with -i the written files stay open from one input file to the next.
 */
export class SedFiles {
  readonly stdout: SedOutputText = new SedOutputText();
  readonly stderr: SedOutputText = new SedOutputText();
  private readonly read = new Map<string, { content: string; pos: number }>();
  private readonly written = new Map<string, SedOutputText>();
  private writtenChars = 0;

  constructor(
    private readonly ctx: RuntimeCommandContext,
    private readonly maxChars: number,
    commands: SedCommand[],
  ) {
    // GNU sed creates these files even when nothing is written to them
    for (const name of writtenFiles(commands)) this.output(name);
  }

  private output(name: string): SedOutputText {
    if (name === "/dev/stdout") return this.stdout;
    if (name === "/dev/stderr") return this.stderr;
    const path = this.ctx.fs.resolvePath(this.ctx.cwd, name);
    let output = this.written.get(path);
    if (!output) {
      output = new SedOutputText();
      this.written.set(path, output);
    }
    return output;
  }

  write(name: string, text: string, open?: boolean): void {
    this.writtenChars += text.length;
    if (this.maxChars > 0 && this.writtenChars > this.maxChars) {
      throw new ExecutionLimitError(
        `sed: output size limit exceeded (${this.maxChars} bytes)`,
        "string_length",
      );
    }
    this.output(name).write(text, open);
  }

  /** What r or R prints: the whole file, or its next line. */
  async readText(name: string, firstLine: boolean): Promise<string> {
    const { fs, cwd, stdin } = this.ctx;
    const path = fs.resolvePath(cwd, name);
    let file = this.read.get(path);
    if (!file) {
      let content = "";
      try {
        content =
          path === "/dev/stdin"
            ? decodeBytesToUtf8(stdin)
            : await this.withDefenseContext("read command file", () =>
                fs.readFile(path),
              );
      } catch (e) {
        rethrowFatalExecutionError(e);
        // File not found - silently ignore (matches GNU sed behavior)
      }
      file = { content, pos: 0 };
      this.read.set(path, file);
    }
    if (!firstLine) return file.content;
    const newline = file.content.indexOf("\n", file.pos);
    const end = newline === -1 ? file.content.length : newline + 1;
    const text = file.content.slice(file.pos, end);
    file.pos = end;
    return text;
  }

  /** Start the R files again, as GNU sed does for each file with -i. */
  rewind(): void {
    for (const file of this.read.values()) file.pos = 0;
  }

  async flush(): Promise<void> {
    for (const [path, { text }] of this.written) {
      try {
        await this.withDefenseContext("flush pending file writes", () =>
          writeFileReplacingSymlink(this.ctx.fs, path, text),
        );
      } catch (e) {
        rethrowFatalExecutionError(e);
        // Write error - silently ignore for now
      }
    }
  }

  private withDefenseContext<T>(
    phase: string,
    op: () => Promise<T>,
  ): Promise<T> {
    return awaitWithDefenseContext(
      this.ctx.requireDefenseContext,
      "sed",
      phase,
      op,
    );
  }
}
