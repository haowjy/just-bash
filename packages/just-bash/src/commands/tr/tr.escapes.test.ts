import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// Expected output recorded from debian:bookworm
describe("tr escapes", () => {
  it.each([
    ["printf '2015 a\\r\\n' | tr -d '\\015'", "2015 a\n"],
    ["printf 'a\\0b\\0' | tr '\\0' ,", "a,b,"],
    ["printf 'a\\0b\\0' | tr '\\000' '\\012'", "a\nb\n"],
    ["printf 'a\\001\\037b 0123-7\\n' | tr -d '\\001-\\037'", "ab 0123-7"],
    ["printf '(8)x\\n' | tr -d '\\0508'", ")x\n"],
    ["printf 'a\\vb\\fc\\n' | tr '\\v\\f' 12", "a1b2c\n"],
    ["printf 'a b\\n' | tr '\\40' '\\137'", "a_b\n"],
    ["printf 'q8\\n' | tr '\\8' z", "qz\n"],
    ["printf 'abc-z\\n' | tr 'a\\-c' 123", "1b32z\n"],
  ])("%s", async (command, stdout) => {
    const result = await new Bash().exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });
});
