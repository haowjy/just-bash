import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// Expected output recorded from debian:bookworm
describe("sed addresses", () => {
  const files = {
    "/n.txt":
      "line 1\nline 2\nline 3\nline 4\nline 5\nline 6\nline 7\nline 8\nline 9\n",
    "/ab.txt": "a\nx\nb\na\ny\nb\na\nz\n",
    "/case.txt": "Start\none\nEND\ntwo\nstart\n",
  };

  it.each([
    [
      "replaces a range of lines with one text",
      "sed '2,4c\\\nnew' n.txt",
      "line 1\nnew\nline 5\nline 6\nline 7\nline 8\nline 9\n",
    ],
    [
      "replaces each pattern range with one text",
      "sed '/a/,/b/c\\\nnew' ab.txt | head -2",
      "new\nnew\n",
    ],
    [
      "replaces every line outside a range",
      "sed '2,8!c\\\nnew' n.txt",
      "new\nline 2\nline 3\nline 4\nline 5\nline 6\nline 7\nline 8\nnew\n",
    ],
    [
      "keeps two ranges with the same address apart",
      "sed -n '2,3p;2,3p' n.txt",
      "line 2\nline 2\nline 3\nline 3\n",
    ],
    [
      "keeps two pattern ranges with the same address apart",
      "sed -n '/a/,/b/p;/a/,/b/=' ab.txt",
      "a\n1\nx\n2\nb\n3\na\n4\ny\n5\nb\n6\na\n7\nz\n8\n",
    ],
    [
      "matches one line when the end is before the start",
      "sed -n '5,2p' n.txt",
      "line 5\n",
    ],
    [
      "matches one line when a pattern's end line has passed",
      "sed -n '/line 5/,2p' n.txt",
      "line 5\n",
    ],
    [
      "starts a pattern range again after a passed end line",
      "sed -n '/a/,2p' ab.txt",
      "a\nx\na\na\n",
    ],
    [
      "opens a range late when its first line was deleted",
      "sed -n '3d;3,5p' n.txt",
      "line 4\nline 5\n",
    ],
    [
      "does not open a range whose lines were all read by N",
      "sed -n 'N;N;N;N;2,4p' n.txt",
      "",
    ],
    [
      "closes a range whose end was read by N",
      "sed -n '2,4{N;N;N;p}' n.txt",
      "line 2\nline 3\nline 4\nline 5\n",
    ],
    [
      "counts ,+N from the line that matched",
      "sed -n '/line 3/,+2p' n.txt",
      "line 3\nline 4\nline 5\n",
    ],
    ["counts ,+0 as one line", "sed -n '3,+0p' n.txt", "line 3\n"],
    [
      "ends ,~N at the next multiple",
      "sed -n '2,~4p' n.txt",
      "line 2\nline 3\nline 4\n",
    ],
    [
      "ends ,~N at the multiple after one it starts on",
      "sed -n '4,~4p' n.txt",
      "line 4\nline 5\nline 6\nline 7\nline 8\n",
    ],
    [
      "ends a range on the first line that a step address matches",
      "sed -n '2,0~2p;3,0~2=;5,9~2=' n.txt",
      "line 2\n3\n4\n5\n6\n7\n8\n9\n",
    ],
    [
      "counts one more line when the end of ,+N was deleted",
      "sed -n '4d;3,+1p' n.txt",
      "line 3\nline 5\n",
    ],
    [
      "repeats a range that starts at every fourth line",
      "sed -n '1~4,+1p' n.txt",
      "line 1\nline 2\nline 5\nline 6\nline 9\n",
    ],
    [
      "looks for the end pattern after the first line",
      "sed -n '1,/line/p' n.txt",
      "line 1\nline 2\n",
    ],
    [
      "looks for the end pattern on the first line with 0",
      "sed -n '0,/line/p' n.txt",
      "line 1\n",
    ],
    [
      "ends a pattern range at the last line",
      "sed -n '/line 8/,$p' n.txt",
      "line 8\nline 9\n",
    ],
    ["negates a range", "sed -n '2,8!p' n.txt", "line 1\nline 9\n"],
    [
      "uses extended syntax in addresses with -E",
      "sed -nE '/^(line 2|line 7)$/p' n.txt",
      "line 2\nline 7\n",
    ],
    [
      "ignores case with I",
      "sed -n '/START/I,/end/Ip' case.txt",
      "Start\none\nEND\nstart\n",
    ],
    [
      "takes another delimiter after a backslash",
      "sed -n '\\,line 2,p;\\%line 3%,\\%5%p' n.txt",
      "line 2\nline 3\nline 4\nline 5\n",
    ],
  ])("%s", async (_name, command, stdout) => {
    const env = new Bash({ files, cwd: "/" });
    const result = await env.exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });

  it.each(["q", "Q"])("rejects a range on %s", async (command) => {
    const env = new Bash({ files, cwd: "/" });
    const result = await env.exec(`sed '1,3${command}' n.txt`);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe("sed: command only uses one address\n");
    expect(result.exitCode).toBe(1);
  });
});
