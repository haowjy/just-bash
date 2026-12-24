import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// Expected output recorded from debian:bookworm
describe("expr matches a basic regex", () => {
  it.each([
    ["expr chapter-12.md : '.*-\\([0-9]*\\)\\.md'", "12\n", 0],
    ["expr abc123 : '[a-z]\\+\\([0-9]\\+\\)'", "123\n", 0],
    ["expr aab : 'a\\+'", "2\n", 0],
    ["expr a+b : 'a+b'", "3\n", 0],
    ["expr 'a|b' : 'a|b'", "3\n", 0],
    ["expr aab : 'ab\\|aab'", "3\n", 0],
    ["expr match abc123 '[a-z]*'", "3\n", 0],
    ["expr abc : b", "0\n", 1],
    ["expr match abc b", "0\n", 1],
    ["expr abc : '\\(z\\)'", "\n", 1],
  ])("%s", async (command, stdout, exitCode) => {
    const result = await new Bash().exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(exitCode);
  });
});
