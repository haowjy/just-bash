import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// Expected output recorded from debian:bookworm
describe("awk backslashes", () => {
  const files = { "/in.txt": "a*b*c\n", "/dash.txt": "one—two\n" };

  it.each([
    [
      "reads escapes in a string",
      'awk \'BEGIN{print "a\\\\b \\"c\\" \\x41g \\101 \\1012"}\'',
      'a\\b "c" Ag A A2\n',
    ],
    [
      "keeps the backslash of other escapes in a string",
      "awk 'BEGIN{print \"\\q \\. \\/ \\&\"}'",
      "\\q \\. \\/ \\&\n",
    ],
    [
      "joins the bytes of one character in a string",
      "awk 'BEGIN{print \"\\xe2\\x80\\x94 \\342\\200\\224\"}'",
      "— —\n",
    ],
    [
      "joins the bytes of one character in a regex",
      "awk '{gsub(/\\xe2\\x80\\x94/, \" - \")}1' dash.txt",
      "one - two\n",
    ],
    [
      "reads escapes after -v like in a string",
      "awk -v x='a\\\\b a\\\\nb \\\"c\\\" \\x41 \\101 \\.' 'BEGIN{print x}'",
      'a\\b a\\nb "c" A A \\.\n',
    ],
    [
      "continues a string on the next line",
      "awk 'BEGIN{print \"a\\\nb\"}'",
      "ab\n",
    ],
    [
      "reads an escaped dot in a regex string",
      'awk \'BEGIN{print match("axb.", "\\."), match("axb.", "\\\\.")}\'',
      "4 4\n",
    ],
    [
      "keeps a backslash before another character in gsub",
      "awk '{gsub(/\\*/, \"\\\\*\")}1' in.txt",
      "a\\*b\\*c\n",
    ],
    [
      "keeps a backslash before a letter in sub",
      "awk '{sub(/b/, \"x\\\\y&\")}1' in.txt",
      "a*x\\yb*c\n",
    ],
    [
      "reads \\\\& as a plain & in gsub",
      "awk '{gsub(/b/, \"[\\\\&]\")}1' in.txt",
      "a*[&]*c\n",
    ],
    [
      "reads \\\\\\\\& as a backslash and the match",
      "awk '{gsub(/b/, \"\\\\\\\\&\")}1' in.txt",
      "a*\\b*c\n",
    ],
    [
      "reads \\\\\\\\ as one backslash in gsub",
      "awk '{gsub(/b/, \"\\\\\\\\\")}1' in.txt",
      "a*\\*c\n",
    ],
    [
      "does not count an empty match after another match",
      'awk \'BEGIN{s="hello"; print gsub(/l*/, "-", s), s}\'',
      "4 -h-e-o-\n",
    ],
  ])("%s", async (_name, command, stdout) => {
    const env = new Bash({ files, cwd: "/" });
    const result = await env.exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });
});
