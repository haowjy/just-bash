import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// Expected output recorded from debian:bookworm
describe("sed output order", () => {
  const files = {
    "/in.txt": "one\ntwo\nthree\n",
    "/open.txt": "one\ntwo",
    "/blank.txt": "one\n\ntwo\n",
    "/add.txt": "added\nmore",
    "/lines.txt": "L1\nL2\n",
    "/one.txt": "only\n",
  };

  it.each([
    [
      "prints inserted text before a later p",
      "sed -n '2{i\\\nnew\np}' in.txt",
      "new\ntwo\n",
    ],
    [
      "prints p, i, = and the line in command order",
      "sed '2{p;=;i\\\nnew\n}' in.txt",
      "one\ntwo\n2\nnew\ntwo\nthree\n",
    ],
    [
      "keeps several i and a texts in order",
      "sed '2{i\\\ni1\ni\\\ni2\na\\\na1\na\\\na2\n}' in.txt",
      "one\ni1\ni2\ntwo\na1\na2\nthree\n",
    ],
    [
      "prints appended text before the line n reads",
      "sed '1{a\\\nnew\nn;s/two/2/}' in.txt",
      "one\nnew\n2\nthree\n",
    ],
    [
      "prints appended text before the line N reads",
      "sed '1{a\\\nnew\nN;s/\\n/+/}' in.txt",
      "new\none+two\nthree\n",
    ],
    [
      "prints n's line before a later =",
      "sed 'n;=' in.txt",
      "one\n2\ntwo\nthree\n",
    ],
    ["prints p before n", "sed -n '1{p;n;p}' in.txt", "one\ntwo\n"],
    [
      "prints queued text when q quits",
      "sed '2{a\\\nnew\nq}' in.txt",
      "one\ntwo\nnew\n",
    ],
    [
      "prints inserted text but no line when Q quits",
      "sed '2{i\\\nnew\nQ}' in.txt",
      "one\nnew\n",
    ],
    [
      "prints appended text each time D restarts",
      "sed '1{N;a\\\nnew\nP;D}' in.txt",
      "one\ntwo\nnew\nthree\n",
    ],
    [
      "prints changed text after earlier output",
      "sed '2{=;c\\\nnew\n}' in.txt",
      "one\n2\nnew\nthree\n",
    ],
    [
      "mixes r and a in command order",
      "sed '1{r lines.txt\na\\\nnew\nR lines.txt\n}' in.txt",
      "one\nL1\nL2\nnew\nL1\ntwo\nthree\n",
    ],
    [
      "ends the script when b in a group has no label",
      "sed '2{s/t/T/;b};s/$/!/' in.txt",
      "one!\nTwo\nthree!\n",
    ],
    [
      "ends the script when t in a group has no label",
      "sed '2{s/t/T/;t};s/$/!/' in.txt",
      "one!\nTwo\nthree!\n",
    ],
    [
      "starts H on an empty hold space with a newline",
      "sed -n 'H;${x;s/\\n/,/g;p}' in.txt",
      ",one,two,three\n",
    ],
    [
      "keeps a blank line that H holds first",
      "sed -n '2,3H;${g;p}' blank.txt",
      "\n\ntwo\n",
    ],
    [
      "double spaces with G and drops nothing",
      "sed 'G' blank.txt",
      "one\n\n\n\ntwo\n\n",
    ],
    [
      "moves a line down with h, d and G",
      "sed '1{h;d};2G' in.txt",
      "two\none\nthree\n",
    ],
    ["keeps a missing final newline", "sed 's/two/2/' open.txt", "one\n2"],
    [
      "adds a newline between copies of a last line without one",
      "sed p open.txt",
      "one\none\ntwo\ntwo",
    ],
    [
      "ends appended text with a newline",
      "sed '$a\\\nnew' open.txt",
      "one\ntwo\nnew\n",
    ],
    [
      "keeps no newline after text inserted before the last line",
      "sed '$i\\\nnew' open.txt",
      "one\nnew\ntwo",
    ],
    [
      "adds a newline when q prints a last line without one",
      "sed '2q' open.txt",
      "one\ntwo\n",
    ],
    [
      "keeps no newline when n finds no next line",
      "sed 'n;n;n' open.txt",
      "one\ntwo",
    ],
    [
      "takes the newline of a held line with x",
      "sed -n 'x;p;x;p' open.txt",
      "\none\n\ntwo",
    ],
    [
      "reverses lines without a final newline",
      "sed -n '1!G;h;$p' open.txt",
      "two\none\n",
    ],
    [
      "prints a last line without a newline with P",
      "sed '$!N;P;D' open.txt",
      "one\ntwo",
    ],
    [
      "writes a last line without a newline with W",
      "sed -n 'W out.txt' open.txt; cat out.txt",
      "one\ntwo",
    ],
    [
      "reads a file without a final newline in the middle",
      "sed '1r add.txt' in.txt",
      "one\nadded\nmoretwo\nthree\n",
    ],
    [
      "reads a file without a final newline at the end",
      "sed '$r add.txt' in.txt",
      "one\ntwo\nthree\nadded\nmore",
    ],
    [
      "reads the lines of a file without a final newline",
      "sed 'R add.txt' in.txt",
      "one\nadded\ntwo\nmorethree\n",
    ],
    [
      "adds the missing newline for an r file that isn't there",
      "sed '$r missing.txt' open.txt",
      "one\ntwo\n",
    ],
    [
      "adds no newline for R once its file has run out",
      "sed '$!R one.txt;$R one.txt' open.txt",
      "one\nonly\ntwo",
    ],
    [
      "writes a last line without a newline to a file",
      "sed -n 'w out.txt' open.txt; cat out.txt",
      "one\ntwo",
    ],
    [
      "reads /dev/stdin with r",
      "printf 'piped\\n' | sed '1r /dev/stdin' in.txt",
      "one\npiped\ntwo\nthree\n",
    ],
  ])("%s", async (_name, command, stdout) => {
    const env = new Bash({ files, cwd: "/" });
    const result = await env.exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });
});
