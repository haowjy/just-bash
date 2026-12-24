import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// GNU tr works on bytes, so these cannot be compared with it beyond a set of
// one character. As for other characters here, a set lists whole characters.
describe("tr with characters outside the basic plane", () => {
  it.each([
    ["translates one character", "tr '😀' '😎'", "a 😎 b 😎 🎉\n"],
    ["translates several", "tr '😀🎉' '😎✨'", "a 😎 b 😎 ✨\n"],
    ["translates to one", "tr 'ab' '🎉'", "🎉 😀 🎉 😀 🎉\n"],
    ["repeats the last one", "tr 'ab' '😎🎉'", "😎 😀 🎉 😀 🎉\n"],
    ["translates a range", "tr '😀-😂' '*'", "a * b * 🎉\n"],
    ["deletes", "tr -d '😀'", "a  b  🎉\n"],
    ["deletes the complement", "tr -cd '😀\\n'", "😀😀\n"],
    ["translates the complement", "tr -c 'ab\\n ' '✨'", "a ✨ b ✨ ✨\n"],
    [
      "translates the complement to it",
      "tr -c 'ab\\n ' '🎉'",
      "a 🎉 b 🎉 🎉\n",
    ],
  ])("%s", async (_name, command, stdout) => {
    const result = await new Bash().exec(`echo 'a 😀 b 😀 🎉' | ${command}`);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });

  it("squeezes repeats", async () => {
    const result = await new Bash().exec("echo '😀😀 aa' | tr -s '😀'");
    expect(result.stdout).toBe("😀 aa\n");
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });
});
