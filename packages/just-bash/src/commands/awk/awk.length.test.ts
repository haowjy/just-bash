import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// Expected output recorded from debian:bookworm
describe("awk length without parentheses", () => {
  const files = { "/in.txt": "a b c\nlonger line\n" };

  it.each([
    ["selects lines by length", "awk 'length > 6' in.txt", "longer line\n"],
    [
      "adds up the lengths",
      "awk '{total += length} END{print total}' in.txt",
      "16\n",
    ],
    [
      "finds the longest line",
      "awk 'length > max {max = length; line = $0} END{print max, line}' in.txt",
      "11 longer line\n",
    ],
    [
      "prints and joins the length",
      "awk '{print length, length \" chars\", length + 1; print length}' in.txt",
      "5 5 chars 6\n5\n11 11 chars 12\n11\n",
    ],
    [
      "passes the length to a function",
      "awk '{print substr($0, 1, length - 1)}' in.txt",
      "a b \nlonger lin\n",
    ],
  ])("%s", async (_name, command, stdout) => {
    const env = new Bash({ files, cwd: "/" });
    const result = await env.exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });
});
