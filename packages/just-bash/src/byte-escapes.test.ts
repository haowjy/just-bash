import { describe, expect, it } from "vitest";
import { Bash } from "./Bash.js";

// Expected output recorded from debian:bookworm
describe("escapes for the bytes of one character", () => {
  it.each([
    ["printf 'Jos\\303\\251 — x\\n'", "José — x\n"],
    ["printf '\\342\\200\\224%s\\n' x", "—x\n"],
    ["printf '%b\\n' 'Jos\\303\\251 \\0303\\0251'", "José é\n"],
    ["echo -e 'don\\xe2\\x80\\x99t — x'", "don’t — x\n"],
    ["echo -e 'Jos\\0303\\0251'", "José\n"],
    ["echo $'Jos\\303\\251 \\xc3\\251'", "José é\n"],
    ["printf '\\xf0\\237\\x98\\200\\n'", "😀\n"],
    ["echo -e '\\x4\\060\\101 \\8'", "\x040\\101 \\8\n"],
  ])("%s", async (command, stdout) => {
    const result = await new Bash().exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });
});
