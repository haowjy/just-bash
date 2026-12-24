import { describe, expect, it } from "vitest";
import { Bash } from "../Bash.js";

// Expected output recorded from debian:bookworm
describe("a backslash before a character that is not ASCII", () => {
  it.each([
    ["echo 'a—b' | sed 's/\\—/ - /'", "a - b\n"],
    ["echo 'a—b' | grep -oE '\\—b'", "—b\n"],
    [
      'echo \'“Hi”\' | awk \'{ gsub("\\“", "<"); gsub(/\\”/, ">"); print }\'',
      "<Hi>\n",
    ],
    ["echo 'a—b' | awk '{ print \"\\—\" }'", "\\—\n"],
    ["expr 'a—b' : 'a\\—'", "2\n"],
    ["[[ 'a—b' =~ a\\—b ]] && echo yes", "yes\n"],
  ])("%s", async (command, stdout) => {
    const result = await new Bash().exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });
});
