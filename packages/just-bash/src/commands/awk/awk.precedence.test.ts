import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// Expected output recorded from debian:bookworm
describe("awk operator precedence", () => {
  const files = { "/in.txt": "a b c\n" };

  it.each([
    [
      "compares joined parts as a whole",
      'awk \'{print $1 " " $2 == "a b", $1 $2 != "ab"}\' in.txt',
      "1 0\n",
    ],
    [
      "compares joined parts in a condition",
      'awk \'{if ($1 "" == "b") print "b"; else print "not b"}\' in.txt',
      "not b\n",
    ],
    [
      "compares joined parts in a pattern",
      'awk \'$1 $2 == "ab" {print "yes"} $1 $2 == "zz" {print "no"}\' in.txt',
      "yes\n",
    ],
    [
      "matches joined parts as a whole",
      'awk \'{print $1 $2 ~ /^ab$/, "a b" ~ $1 " " $2}\' in.txt',
      "1 1\n",
    ],
    [
      "joins the results of arithmetic",
      'awk \'{print 1 + 1 " " 2 * 3, 1 " " -1}\' in.txt',
      "2 6 1-1\n",
    ],
    [
      "joins what ++ and -- change first",
      'awk \'{f = "ch" ++n ".md"; print f, "x" --n, n}\' in.txt',
      "ch1.md x0 0\n",
    ],
    [
      "prints every value in parentheses",
      "awk '{print($1, $2); print($3, $2) > \"out.txt\"}' in.txt; cat out.txt",
      "a b\nc b\n",
    ],
    [
      "writes a conditional to a file",
      'awk \'{print NR == 1 ? "first" : "rest" > "out.txt"}\' in.txt; cat out.txt',
      "first\n",
    ],
    [
      "compares with > in parentheses in print",
      "awk '{print (2 > 1), (1 > 2) \"x\"}' in.txt",
      "1 0x\n",
    ],
    [
      "assigns in print before a redirection",
      "awk '{print x = 5 > \"out.txt\"}' in.txt; cat out.txt",
      "5\n",
    ],
    [
      "continues print on the next line after a comma",
      "awk '{print $1,\n $2}' in.txt",
      "a b\n",
    ],
  ])("%s", async (_name, command, stdout) => {
    const env = new Bash({ files, cwd: "/" });
    const result = await env.exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });
});
