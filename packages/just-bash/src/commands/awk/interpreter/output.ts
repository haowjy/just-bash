import { utf8ByteLength } from "../../../encoding.js";
import { rethrowFatalExecutionError } from "../../../fatal-execution-error.js";
import { ExecutionLimitError } from "../../../interpreter/errors.js";
import { awaitWithDefenseContext } from "../../../security/defense-context.js";
import type { AwkRuntimeContext } from "./context.js";

/** A file that `>` or `>>` opened and close() has not closed. */
export interface AwkOutputFile {
  path: string;
  /** Text that is not in the file yet */
  pending: string;
  /** Replace what is in the file: the first write after `>` */
  replace: boolean;
  /** Whether the file has to be written, if only to create it */
  dirty: boolean;
}

function outputLimitError(ctx: AwkRuntimeContext): ExecutionLimitError {
  return new ExecutionLimitError(
    `awk: output size limit exceeded (${ctx.maxOutputSize} bytes)`,
    "output_size",
    ctx.output,
  );
}

/** Print to the standard output. */
export function writeStdout(ctx: AwkRuntimeContext, text: string): void {
  ctx.output += text;
  if (ctx.maxOutputSize > 0 && ctx.output.length > ctx.maxOutputSize) {
    throw outputLimitError(ctx);
  }
}

/**
 * Print to a file. The text is kept until something can read the file, so that
 * many short prints cost one write. The output limit bounds what is kept.
 */
export function writeToFile(
  ctx: AwkRuntimeContext,
  redirect: ">" | ">>",
  name: string,
  text: string,
): void {
  if (name === "/dev/stdout" || !ctx.fs || !ctx.cwd) {
    writeStdout(ctx, text);
    return;
  }
  const bytes = utf8ByteLength(text);
  if (ctx.maxOutputSize > 0 && bytes > ctx.maxOutputSize - ctx.fileWriteBytes) {
    throw outputLimitError(ctx);
  }
  ctx.fileWriteBytes += bytes;
  if (name === "/dev/stderr") {
    ctx.errorOutput += text;
    return;
  }

  let file = ctx.outputFiles.get(name);
  if (!file) {
    const path = ctx.fs.resolvePath(ctx.cwd, name);
    file = { path, pending: "", replace: redirect === ">", dirty: true };
    ctx.outputFiles.set(name, file);
  }
  file.pending += text;
  file.dirty = true;
}

/** Bring one file, or all of them, up to date with what was printed. */
export async function flushOutputFiles(
  ctx: AwkRuntimeContext,
  only?: string,
): Promise<void> {
  const { fs } = ctx;
  if (!fs) return;
  let failure: unknown;
  for (const [name, file] of ctx.outputFiles) {
    if (!file.dirty || (only !== undefined && name !== only)) continue;
    const { path, pending, replace } = file;
    file.pending = "";
    file.replace = false;
    file.dirty = false;
    try {
      await awaitWithDefenseContext(
        ctx.requireDefenseContext,
        "awk",
        "output file write",
        () =>
          replace ? fs.writeFile(path, pending) : fs.appendFile(path, pending),
      );
    } catch (e) {
      rethrowFatalExecutionError(e);
      failure ??= e;
    }
  }
  if (failure !== undefined) throw failure;
}

/** close(): 0, or -1 when nothing by that name is open. */
export async function closeStream(
  ctx: AwkRuntimeContext,
  name: string,
): Promise<number> {
  await awaitWithDefenseContext(
    ctx.requireDefenseContext,
    "awk",
    "output file close",
    () => flushOutputFiles(ctx, name),
  );
  const closed = [
    ctx.outputFiles.delete(name),
    ctx.getlineFileStreams.delete(name),
    ctx.getlineCommandStreams.delete(name),
  ];
  return closed.includes(true) ? 0 : -1;
}
