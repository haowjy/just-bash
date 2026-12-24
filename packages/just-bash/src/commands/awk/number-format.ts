export interface NumberFormat {
  flags: string;
  width: number;
  /** Undefined when the format has none */
  precision: number | undefined;
}

/** toFixed for a positive number, but an exact tie goes to the even digit as in C. */
function fixed(num: number, digits: number): string {
  if (num >= 1e21) {
    return (
      BigInt(num).toString() + (digits > 0 ? `.${"0".repeat(digits)}` : "")
    );
  }
  const rounded = num.toFixed(digits);
  const extra = 40;
  if (digits + extra > 100) return rounded;
  const exact = num.toFixed(digits + extra);
  if (exact[exact.length - extra] !== "5") return rounded;
  if (!/^0*$/.test(exact.slice(exact.length - extra + 1))) return rounded;
  const cut = exact.slice(0, exact.length - extra).replace(/\.$/, "");
  return /[02468]$/.test(cut) ? cut : rounded;
}

/** toExponential with an exponent of at least two digits. */
function exponential(num: number, digits: number): string {
  return num.toExponential(digits).replace(/e([+-])(\d)$/, "e$10$2");
}

/** %g: the shorter of both forms, without zeros at the end. */
function general(num: number, precision: number, keepZeros: boolean): string {
  const digits = Math.max(precision, 1);
  const exponent =
    num === 0 ? 0 : Number(num.toExponential(digits - 1).split("e")[1]);
  const usesExponent = exponent < -4 || exponent >= digits;
  const text = usesExponent
    ? exponential(num, digits - 1)
    : fixed(num, digits - 1 - exponent);
  return keepZeros || !text.includes(".")
    ? text
    : text.replace(/\.?0+(?=e|$)/, "");
}

function integer(num: number): string {
  const whole = Math.trunc(num);
  return whole >= 1e21 ? BigInt(whole).toString() : String(whole);
}

/** Format one number for a printf conversion: one of d i u f F e E g G x X o. */
export function formatNumber(
  spec: string,
  num: number,
  { flags, width, precision }: NumberFormat,
): string {
  const size = Math.abs(num);
  const kind = spec.toLowerCase();
  const isInteger = "diuxo".includes(kind);
  const alternate = flags.includes("#");
  let digits: string;
  let prefix = "";
  if (!Number.isFinite(num)) {
    digits = Number.isNaN(num) ? "nan" : "inf";
  } else if (kind === "f") {
    digits = fixed(size, precision ?? 6);
  } else if (kind === "e") {
    digits = exponential(size, precision ?? 6);
  } else if (kind === "g") {
    digits = general(size, precision ?? 6, alternate);
  } else {
    digits =
      kind === "x" || kind === "o"
        ? Math.trunc(size).toString(kind === "x" ? 16 : 8)
        : integer(size);
    digits = digits.padStart(precision ?? 0, "0");
    if (alternate && size >= 1) {
      if (kind === "x") prefix = "0x";
      if (kind === "o" && !digits.startsWith("0")) prefix = "0";
    }
  }

  const isNegative = isInteger ? Math.trunc(num) < 0 : num < 0;
  if (isNegative) prefix = `-${prefix}`;
  else if (flags.includes("+")) prefix = `+${prefix}`;
  else if (flags.includes(" ")) prefix = ` ${prefix}`;

  // A precision of an integer says how many digits to pad to instead
  const padsWithZeros =
    flags.includes("0") &&
    Number.isFinite(num) &&
    !(isInteger && precision !== undefined);
  if (padsWithZeros && !flags.includes("-")) {
    digits = digits.padStart(width - prefix.length, "0");
  }
  const text = prefix + digits;
  const cased = spec === kind ? text : text.toUpperCase();
  return flags.includes("-") ? cased.padEnd(width) : cased.padStart(width);
}
