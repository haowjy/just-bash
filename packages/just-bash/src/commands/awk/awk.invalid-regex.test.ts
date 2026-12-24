import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

describe("awk ends at a regex that is not valid", () => {
  it.each([
    [
      "echo x | awk '{ print \"a\" } /(/'",
      "a\n",
      2,
      "awk: Invalid regular expression: /(/",
    ],
    [
      'echo x | awk \'{ gsub("[", "") } 1\'',
      "",
      2,
      "awk: Invalid regular expression: /[/",
    ],
    [
      "echo x | awk '$0 ~ \"(\"'",
      "",
      2,
      "awk: Invalid regular expression: /(/",
    ],
    [
      "echo x | awk '{ print match($0, \"(\") }'",
      "",
      2,
      "awk: Invalid regular expression: /(/",
    ],
    [
      "echo x | awk '{ print split($0, a, \"((\") }'",
      "",
      2,
      "awk: Invalid regular expression: /((/",
    ],
    ["echo x | awk -F '((' 1", "", 2, "awk: Invalid regular expression: /((/"],
  ])("%s", async (command, stdout, exitCode, stderr) => {
    const result = await new Bash().exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toContain(stderr);
    expect(result.exitCode).toBe(exitCode);
  });
});
