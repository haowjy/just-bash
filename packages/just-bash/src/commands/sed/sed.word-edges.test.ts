import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// Expected output recorded from debian:bookworm
describe("sed word edges", () => {
  const files = {
    "/in.txt": "the other lathe\nfoo-bar, _x9 (baz)\n",
    "/a.txt": "a<b>c\n",
  };

  it.each([
    [
      "matches whole words with \\< and \\>",
      "sed 's/\\<the\\>/X/g' in.txt",
      "X other lathe\nfoo-bar, _x9 (baz)\n",
    ],
    [
      "marks only word starts with \\<",
      "sed 's/\\</[/g' in.txt",
      "[the [other [lathe\n[foo-[bar, [_x9 ([baz)\n",
    ],
    [
      "marks only word ends with \\>",
      "sed 's/\\>/]/g' in.txt",
      "the] other] lathe]\nfoo]-bar], _x9] (baz])\n",
    ],
    [
      "reads \\< and \\> with -E",
      "sed -E 's/\\<(o|b)[a-z]+\\>/X/g' in.txt",
      "the X lathe\nfoo-X, _x9 (X)\n",
    ],
    [
      "reads \\< in an address",
      "sed -n '/\\<lathe/p;/\\<athe/p' in.txt",
      "the other lathe\n",
    ],
    ["keeps plain < and >", "sed 's/<b>/X/' a.txt", "aXc\n"],
    [
      "reads \\< after \\|",
      "sed 's/zz\\|\\<l/X/' in.txt",
      "the other Xathe\nfoo-bar, _x9 (baz)\n",
    ],
    [
      "matches the ends of the pattern space with \\` and \\'",
      'sed -n "N;s/\\\\\\`the/X/;s/)\\\\\'/Y/;p" in.txt',
      "X other lathe\nfoo-bar, _x9 (bazY\n",
    ],
  ])("%s", async (_name, command, stdout) => {
    const env = new Bash({ files, cwd: "/" });
    const result = await env.exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });
});
