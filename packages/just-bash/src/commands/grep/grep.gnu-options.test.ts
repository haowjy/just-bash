import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// Expected output recorded from debian:bookworm
describe("grep options and file names", () => {
  const files = {
    "/w/a": "x1\nq\nq\nq\nx2\n",
    "/w/b": "q\nx3\nq\n",
    "/w/d/f": "x4\n",
    "/w/d/.hid": "x5\n",
    "/w/d/.h/g": "x6\n",
    "/w/Draft [2].md": "x7\n",
  };

  it.each([
    ["grep -H x b", "b:x3\n"],
    ["grep -Hh x b", "x3\n"],
    ["grep -H x <b", "(standard input):x3\n"],
    ["grep --label=L -H x <b", "L:x3\n"],
    ["grep -nA1 x1 a", "1:x1\n2-q\n"],
    ["grep -n1 x2 a", "4-q\n5:x2\n"],
    ["grep --context=1 x2 a", "q\nx2\n"],
    ["grep -A1 x a b", "a:x1\na-q\n--\na:x2\n--\nb:x3\nb-q\n"],
    ["grep --no-group-separator -A1 x a", "x1\nq\nx2\n"],
    ["grep -oA1 x. a", "x1\n--\nx2\n"],
    ["grep -co x a", "2\n"],
    ["echo xx | grep -co x", "1\n"],
    ["grep -ne x3 b", "2:x3\n"],
    ["grep -ex3 b", "x3\n"],
    ["grep --regexp x3 b", "x3\n"],
    ["grep -aI --color=auto x3 b", "x3\n"],
    ["grep -l x <a", "(standard input)\n"],
    ["grep -lZ x7 *.md | xargs -0 cat", "x7\n"],
    ["grep x 'Draft [2].md'", "x7\n"],
    ["grep -r x d | sort", "d/.h/g:x6\nd/.hid:x5\nd/f:x4\n"],
    ["grep -r x4 d/", "d/f:x4\n"],
    ["grep -r x4 .", "./d/f:x4\n"],
    ["grep -r x4", "d/f:x4\n"],
    ["grep -r x b", "x3\n"],
    ["grep -r --include f x d", "d/f:x4\n"],
    ["grep -d skip x d b", "b:x3\n"],
  ])("%s", async (command, stdout) => {
    const env = new Bash({ files, cwd: "/w" });
    const result = await env.exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });

  it.each([
    ["grep x d b", "b:x3\n", "grep: d: Is a directory\n", 2],
    ["grep -r x no b", "b:x3\n", "grep: no: No such file or directory\n", 2],
    ["grep -s x no b", "b:x3\n", "", 2],
    ["grep -q x no b", "", "grep: no: No such file or directory\n", 0],
    ["grep -m0 x b", "", "", 1],
    ["grep x '*'", "", "grep: *: No such file or directory\n", 2],
    ["grep -A x b", "", "grep: x: invalid context length argument\n", 2],
    ["grep -mx x b", "", "grep: invalid max count\n", 2],
    ["grep -e", "", "grep: option requires an argument -- 'e'\n", 2],
    ["grep -Q x b", "", "grep: invalid option -- 'Q'\n", 2],
  ])("%s", async (command, stdout, stderr, exitCode) => {
    const env = new Bash({ files, cwd: "/w" });
    const result = await env.exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe(stderr);
    expect(result.exitCode).toBe(exitCode);
  });
});
