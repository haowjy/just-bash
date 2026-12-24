/**
 * AWK Record Reading
 *
 * Splits the main input, files and command output into records.
 */

import { ExecutionLimitError } from "../../../interpreter/errors.js";
import type { AwkRuntimeContext } from "./context.js";

/** Text being read as records, up to `pos` so far. */
export interface RecordReader {
  readonly content: string;
  pos: number;
  records: number;
}

export function createRecordReader(content: string): RecordReader {
  return { content, pos: 0, records: 0 };
}

/**
 * Read the next record. RS is looked at for every record, because a program can
 * change it partway through its input. Undefined at the end.
 */
export function readRecord(
  ctx: AwkRuntimeContext,
  reader: RecordReader,
): string | undefined {
  const { content } = reader;
  const paragraphs = ctx.RS === "";
  if (paragraphs) {
    while (content[reader.pos] === "\n") reader.pos++;
  }
  if (reader.pos >= content.length) return undefined;

  if (reader.records >= ctx.maxArrayElements) {
    throw new ExecutionLimitError(
      `record array limit exceeded (${ctx.maxArrayElements})`,
      "array_elements",
    );
  }
  reader.records++;

  const start = reader.pos;
  if (paragraphs) {
    // Newlines after the blank line are skipped by the next read
    const end = content.indexOf("\n\n", start);
    reader.pos = end === -1 ? content.length : end + 2;
    if (end !== -1) return content.slice(start, end);
    return content.slice(start, content.endsWith("\n") ? -1 : undefined);
  }

  let end: number;
  let next: number;
  if (typeof ctx.recordSep === "string") {
    end = content.indexOf(ctx.recordSep, start);
    next = end + ctx.recordSep.length;
  } else {
    ctx.recordSep.lastIndex = start;
    let match = ctx.recordSep.exec(content);
    // An empty match separates nothing
    while (match?.[0] === "") match = ctx.recordSep.exec(content);
    end = match ? match.index : -1;
    next = match ? end + match[0].length : -1;
  }
  reader.pos = end === -1 ? content.length : next;
  return content.slice(start, end === -1 ? undefined : end);
}
