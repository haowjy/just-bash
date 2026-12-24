import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// Expected output recorded from debian:bookworm
describe("awk number formats", () => {
  const files = { "/in.txt": "3 7 12x\n" };

  it.each([
    [
      "joins a fraction with six digits",
      'awk \'{avg = $1 / $2; print "avg " avg, 100 / 3 "%", length(avg)}\' in.txt',
      "avg 0.428571 33.3333% 8\n",
    ],
    [
      "assigns a fraction to a field with six digits",
      "awk '{$1 = 2 / 3; print}' in.txt",
      "0.666667 7 12x\n",
    ],
    [
      "prints a fraction for %s",
      "awk 'BEGIN{printf \"%s %s\\n\", 1 / 3, 0.1 + 0.2}'",
      "0.333333 0.3\n",
    ],
    [
      "cuts int toward zero",
      "awk 'BEGIN{print int(-3.7), int(3.7), int(-0.5), int(\"-2.5x\")}'",
      "-3 3 0 -2\n",
    ],
    [
      "cuts %d toward zero and reads a number at the start",
      'awk \'{printf "%d %d %i %u\\n", -3.9, $3, " 7 ", 5}\' in.txt',
      "-3 12 7 5\n",
    ],
    [
      "writes exponents with two digits",
      "awk 'BEGIN{print 1e-7, 1234567.8; printf \"%e %.2E %g %G\\n\", 12345.678, 0.00012, 0.00001, 1e-10}'",
      "1e-07 1.23457e+06\n1.234568e+04 1.20E-04 1e-05 1E-10\n",
    ],
    [
      "keeps the zeros of an exponent",
      "awk 'BEGIN{printf \"%g %g %g\\n\", 1e20, 1e10, 1.5e100}'",
      "1e+20 1e+10 1.5e+100\n",
    ],
    [
      "prints %g without zeros at the end",
      "awk 'BEGIN{printf \"%g %g %.3g %.0g %g\\n\", 100, 1500, 1234567, 15, 0.0001}'",
      "100 1500 1.23e+06 2e+01 0.0001\n",
    ],
    [
      "rounds a tie to the even digit",
      "awk 'BEGIN{printf \"%.0f %.0f %.1f %.2f %.f\\n\", 2.5, 3.5, 0.25, 0.375, 1.5}'",
      "2 4 0.2 0.38 2\n",
    ],
    [
      "pads and signs fractions",
      "awk 'BEGIN{printf \"%07.2f|%+.1f|% .1f|%-7.2f|%+08.1f|\\n\", -1.5, 2, 3, 2.5, 4}'",
      "-001.50|+2.0| 3.0|2.50   |+00004.0|\n",
    ],
    [
      "prints the alternate forms of %x and %o",
      "awk 'BEGIN{printf \"%#x %#o %x %X %05x\\n\", 255, 8, 255, 255, 255}'",
      "0xff 010 ff FF 000ff\n",
    ],
    [
      "leaves escapes in the format alone after the string is read",
      "awk 'BEGIN{printf \"a\\\\\\\\nb\\n\"}'",
      "a\\\\nb\n",
    ],
  ])("%s", async (_name, command, stdout) => {
    const env = new Bash({ files, cwd: "/" });
    const result = await env.exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });
});
