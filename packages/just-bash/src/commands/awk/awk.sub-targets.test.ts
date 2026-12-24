import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// Expected output recorded from debian:bookworm
describe("awk sub and gsub targets", () => {
  const files = { "/in.txt": "a   b  a\n", "/path.txt": "and/or and /b/\n" };

  it.each([
    [
      "matches a slash in a string",
      'awk \'{gsub("/", "-")}1\' path.txt',
      "and-or and -b-\n",
    ],
    [
      "keeps slashes around a regex in a string",
      'awk \'{gsub("/b/", "-")}1\' path.txt',
      "and/or and -\n",
    ],
    [
      "matches a slash in a string with match",
      "awk '{print match($0, \"/\")}' path.txt",
      "4\n",
    ],
    [
      "leaves the line alone when a field did not change",
      "awk '{print gsub(/z/, \"y\", $2); print}' in.txt",
      "0\na   b  a\n",
    ],
    [
      "rebuilds the line when a field changed",
      "awk '{print sub(/b/, \"y\", $2); print}' in.txt",
      "1\na y a\n",
    ],
    [
      "changes an array element",
      'awk \'{s["k"] = "aXa"; print gsub(/a/, "b", s["k"]), s["k"], $0}\' in.txt',
      "2 bXb a   b  a\n",
    ],
    [
      "changes an element with two subscripts",
      "awk '{s[1, 2] = $1; sub(/a/, \"b\", s[1, 2]); print s[1, 2], $1}' in.txt",
      "b a\n",
    ],
    [
      "changes the last field",
      "awk '{sub(/a/, \"q\", $NF)}1' in.txt",
      "a b q\n",
    ],
    [
      "changes a built-in variable",
      'awk \'BEGIN{OFS = "a-a"; gsub(/a/, "", OFS); print 1, 2}\'',
      "1-2\n",
    ],
    ["rebuilds the line for NF=NF", "awk '{NF = NF; print}' in.txt", "a b a\n"],
  ])("%s", async (_name, command, stdout) => {
    const env = new Bash({ files, cwd: "/" });
    const result = await env.exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });
});
