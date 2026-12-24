import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// Expected output recorded from debian:bookworm
describe("escaped quotes in printf", () => {
  it.each([
    ["printf 'She said \\\"hi\\\"\\n'", 'She said "hi"\n'],
    ['printf "don\\\\\'t\\\\?\\n"', "don't?\n"],
    ["printf '\\\\\"\\-\\n'", '\\"\\-\n'],
    ["printf '%b\\n' 'a\\\"b'", 'a\\"b\n'],
  ])("%s", async (command, stdout) => {
    const result = await new Bash().exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });
});
