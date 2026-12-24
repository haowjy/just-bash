/**
 * AWK Variable and Array Operations
 *
 * Handles user variables, built-in variables, and arrays.
 */

import { ExecutionLimitError } from "../../../interpreter/errors.js";
import type { AwkRuntimeContext } from "./context.js";
import {
  ensureFieldCount,
  parseSeparator,
  rebuildLine,
  setFieldSeparator,
} from "./fields.js";
import { toAwkString, toNumber } from "./type-coercion.js";
import type { AwkValue } from "./types.js";

/**
 * Get a variable value. Handles built-in variables.
 */
export function getVariable(ctx: AwkRuntimeContext, name: string): AwkValue {
  switch (name) {
    case "FS":
      return ctx.FS;
    case "OFS":
      return ctx.OFS;
    case "RS":
      return ctx.RS;
    case "ORS":
      return ctx.ORS;
    case "OFMT":
      return ctx.OFMT;
    case "NR":
      return ctx.NR;
    case "NF":
      return ctx.NF;
    case "FNR":
      return ctx.FNR;
    case "FILENAME":
      return ctx.FILENAME;
    case "RSTART":
      return ctx.RSTART;
    case "RLENGTH":
      return ctx.RLENGTH;
    case "SUBSEP":
      return ctx.SUBSEP;
    case "ARGC":
      return ctx.ARGC;
  }

  return ctx.vars[name] ?? "";
}

/**
 * Set a variable value. Handles built-in variables with special behavior.
 */
export function setVariable(
  ctx: AwkRuntimeContext,
  name: string,
  value: AwkValue,
): void {
  switch (name) {
    case "FS":
      setFieldSeparator(ctx, toAwkString(value));
      return;
    case "OFS":
      ctx.OFS = toAwkString(value);
      return;
    case "RS":
      ctx.RS = toAwkString(value);
      ctx.recordSep = parseSeparator(ctx.RS);
      return;
    case "ORS":
      ctx.ORS = toAwkString(value);
      return;
    case "OFMT":
      ctx.OFMT = toAwkString(value);
      return;
    case "NR":
      ctx.NR = Math.floor(toNumber(value));
      return;
    case "NF": {
      const newNF = Math.floor(toNumber(value));
      if (!Number.isFinite(newNF)) {
        // Rejects NaN and both infinities before touching fields
        ensureFieldCount(ctx, newNF);
      } else if (newNF < 0) {
        throw new Error("NF set to negative value");
      } else if (newNF < ctx.NF) {
        ctx.fields = ctx.fields.slice(0, newNF);
      } else {
        ensureFieldCount(ctx, newNF);
      }
      // Also when NF stays the same: NF=NF is a way to apply OFS
      rebuildLine(ctx);
      ctx.NF = newNF;
      return;
    }
    case "FNR":
      ctx.FNR = Math.floor(toNumber(value));
      return;
    case "FILENAME":
      ctx.FILENAME = toAwkString(value);
      return;
    case "RSTART":
      ctx.RSTART = Math.floor(toNumber(value));
      return;
    case "RLENGTH":
      ctx.RLENGTH = Math.floor(toNumber(value));
      return;
    case "SUBSEP":
      ctx.SUBSEP = toAwkString(value);
      return;
  }

  ctx.vars[name] = value;
}

/** The array a name stands for: a function's parameter stands for another. */
export function resolveArrayName(
  ctx: AwkRuntimeContext,
  array: string,
): string {
  return ctx.arrayAliases.get(array) ?? array;
}

/**
 * Get an array, or undefined when nothing was stored in it.
 */
export function getArray(
  ctx: AwkRuntimeContext,
  array: string,
): Record<string, AwkValue> | undefined {
  return ctx.arrays[resolveArrayName(ctx, array)];
}

/**
 * Get an array element value. As in any awk, asking for one creates it.
 */
export function getArrayElement(
  ctx: AwkRuntimeContext,
  array: string,
  key: string,
): AwkValue {
  if (!hasArrayElement(ctx, array, key)) setArrayElement(ctx, array, key, "");
  return getArray(ctx, array)?.[key] ?? "";
}

/**
 * Set an array element value.
 */
export function setArrayElement(
  ctx: AwkRuntimeContext,
  array: string,
  key: string,
  value: AwkValue,
): void {
  const name = resolveArrayName(ctx, array);
  if (!ctx.arrays[name]) {
    // Use null-prototype to prevent prototype pollution with user-controlled keys
    ctx.arrays[name] = Object.create(null);
  }
  if (!(key in ctx.arrays[name])) {
    if (ctx.arrayElementCount >= ctx.maxArrayElements) {
      throw new ExecutionLimitError(
        `array element limit exceeded (${ctx.maxArrayElements})`,
        "array_elements",
      );
    }
    ctx.arrayElementCount++;
  }
  ctx.arrays[name][key] = value;
}

/**
 * Check if an array element exists.
 */
export function hasArrayElement(
  ctx: AwkRuntimeContext,
  array: string,
  key: string,
): boolean {
  const elements = getArray(ctx, array);
  return elements !== undefined && key in elements;
}

/**
 * Delete an array element.
 */
export function deleteArrayElement(
  ctx: AwkRuntimeContext,
  array: string,
  key: string,
): void {
  const elements = getArray(ctx, array);
  if (elements && key in elements) {
    ctx.arrayElementCount--;
    delete elements[key];
  }
}

/**
 * Delete an entire array.
 */
export function deleteArray(ctx: AwkRuntimeContext, array: string): void {
  const name = resolveArrayName(ctx, array);
  ctx.arrayElementCount -= Object.keys(ctx.arrays[name] ?? {}).length;
  delete ctx.arrays[name];
}
