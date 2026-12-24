import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// Expected output recorded from debian:bookworm
describe("grep word edges", () => {
  const files = {
    "/in.txt":
      'the other\nlathe\nbathed\nx"foo\n "foo\nfoo"\nsay - so\na-b\n\na<b\n',
  };

  it.each([
    [
      "matches word starts with \\<",
      "grep -n '\\<the' in.txt",
      "1:the other\n",
    ],
    [
      "matches word ends with \\>",
      "grep -n 'the\\>' in.txt",
      "1:the other\n2:lathe\n",
    ],
    [
      "matches whole words with -E",
      "grep -nE '\\<(the|foo)\\>' in.txt",
      '1:the other\n4:x"foo\n5: "foo\n6:foo"\n',
    ],
    [
      "prints words with -o",
      "grep -o '\\<[a-z]*\\>' in.txt",
      "the\nother\nlathe\nbathed\nx\nfoo\nfoo\nfoo\nsay\nso\na\nb\na\nb\n",
    ],
    ["keeps a plain <", "grep -n '<' in.txt", "10:a<b\n"],
    [
      "matches with -w a pattern that starts with a quote",
      "grep -nw '\"foo' in.txt",
      '5: "foo\n',
    ],
    [
      "reads \\< in brackets as characters",
      "echo 'a<b' | grep -o '[]\\<]'",
      "<\n",
    ],
    [
      "matches with -w a pattern that ends with a quote",
      "grep -nw 'foo\"' in.txt",
      '6:foo"\n',
    ],
    [
      "matches with -w a pattern without word characters",
      "grep -nw -e '-' in.txt",
      "7:say - so\n",
    ],
    [
      "matches with -w an empty pattern",
      "grep -nw '' in.txt",
      '5: "foo\n6:foo"\n7:say - so\n9:\n',
    ],
    [
      "matches with -w either of two words",
      "grep -nwE 'the|so' in.txt",
      "1:the other\n7:say - so\n",
    ],
    ["reads \\< as a plain < with -P", "grep -nP 'a\\<b' in.txt", "10:a<b\n"],
  ])("%s", async (_name, command, stdout) => {
    const env = new Bash({ files, cwd: "/" });
    const result = await env.exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });
});
