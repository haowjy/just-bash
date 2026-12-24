import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// Expected output recorded from debian:bookworm
describe("grep patterns", () => {
  it.each([
    ["echo aab | grep -o 'a\\+'", "aa\n"],
    ["echo Rene | grep -o 'Ren\\(e\\)\\?'", "Rene\n"],
    ["echo 'a+b a?b' | grep -o 'a+b'", "a+b\n"],
    ["echo aaa | grep -o 'a\\{,2\\}'", "aa\na\n"],
    ["echo aaa | grep -oE 'a{,2}'", "aa\na\n"],
    ["echo 'a{2}' | grep 'a{2}'", "a{2}\n"],
    ["printf 'end\\nlight\\n' | grep 'end$\\|light'", "end\nlight\n"],
    ["printf 'why?\\nwhy\\n' | grep '[!?]'", "why?\n"],
    ["echo 'a\\b' | grep -o '[\\]'", "\\\n"],
    ["echo 'a\\b' | grep -oE '[\\b]+'", "\\b\n"],
    ["echo 'a]b' | grep -o '[]]b'", "]b\n"],
    ["echo '*a' | grep '^*a'", "*a\n"],
    ["echo 'x [[1]]' | grep -o '\\[[^]]*]]'", "[[1]]\n"],
    ["echo Mara | grep -P '(?i)mara'", "Mara\n"],
    ["echo Mara | grep -P '(?i:m)ara'", "Mara\n"],
  ])("%s", async (command, stdout) => {
    const result = await new Bash().exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });
});
