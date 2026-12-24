import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// Expected output recorded from debian:bookworm
describe("awk joined parts", () => {
  const files = { "/in.txt": "one\ntwo\n" };

  it.each([
    [
      "writes to a file named by joined parts",
      'awk \'{print > "part" NR ".md"}\' in.txt; cat part1.md part2.md',
      "one\ntwo\n",
    ],
    [
      "appends to a file named by joined parts",
      'awk \'{print >> "all" ".md"}\' in.txt; cat all.md',
      "one\ntwo\n",
    ],
    [
      "joins a field and a call in the file name",
      "awk '{print NR, $1 > $1 toupper(\"x\")}' in.txt; cat oneX twoX",
      "1 one\n2 two\n",
    ],
    [
      "joins the parts of a printf file name",
      'awk \'{printf "%s,", $0 > "p" NR % 2}\' in.txt; cat p1 p0',
      "one,two,",
    ],
    [
      "joins a file name after printf with parentheses",
      'awk \'{printf("%s\\n", $0) > "q" NR+1}\' in.txt; cat q2 q3',
      "one\ntwo\n",
    ],
    [
      "reads a file name in parentheses",
      "awk '{print > (\"r\" NR)}' in.txt; cat r1 r2",
      "one\ntwo\n",
    ],
    [
      "joins a variable and parentheses",
      'awk \'BEGIN{s="A"; print s (1 ? "B" : "C"); s = s ("x"); print s}\'',
      "AB\nAx\n",
    ],
    [
      "joins a number and parentheses",
      "awk 'BEGIN{n=2; print n (3), n (1+1) \"z\"}'",
      "23 22z\n",
    ],
    [
      "calls a builtin with a space before its parentheses",
      'awk \'BEGIN{print length ("abc"), substr ("hello", 2, 3)}\'',
      "3 ell\n",
    ],
    [
      "calls a function that is defined later",
      "awk 'BEGIN{print twice(4)} function twice(n) {return n * 2}'",
      "8\n",
    ],
  ])("%s", async (_name, command, stdout) => {
    const env = new Bash({ files, cwd: "/" });
    const result = await env.exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });
});
