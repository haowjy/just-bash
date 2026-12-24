import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// Expected output recorded from debian:bookworm
describe("what expr takes as a number", () => {
  it.each([
    ["expr '3 miles' = '3 bells'", "0\n", 1, ""],
    ["expr 010 = 10", "1\n", 0, ""],
    ["expr -5 '<' 3", "1\n", 0, ""],
    ["expr 10 = 10.0", "0\n", 1, ""],
    ["expr 3x + 1", "", 2, "non-integer argument"],
  ])("%s", async (command, stdout, exitCode, stderr) => {
    const result = await new Bash().exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toContain(stderr);
    expect(result.exitCode).toBe(exitCode);
  });
});
