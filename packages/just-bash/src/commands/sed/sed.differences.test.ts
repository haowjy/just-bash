import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// Where this sed is not GNU sed on purpose
describe("sed differences from GNU", () => {
  it.each([
    [
      "prints the text of c when the input ends before the range",
      "printf 'one\\ntwo\\nthree\\n' | sed '2,9c\\new'",
      "one\nnew\n",
    ],
    [
      "prints the text of c when the last line of a range never comes",
      "printf 'one\\ntwo\\nthree\\n' | sed '/two/,/nine/c\\new'",
      "one\nnew\n",
    ],
    [
      "capitalizes with \\u before \\L",
      "echo 'BIG word' | sed 's/.*/\\u\\L&/'",
      "Big word\n",
    ],
    [
      "writes two letters for one when \\U needs them",
      "echo 'straße' | sed 's/.*/\\U&/'",
      "STRASSE\n",
    ],
  ])("%s", async (_name, command, stdout) => {
    const result = await new Bash().exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });
});
