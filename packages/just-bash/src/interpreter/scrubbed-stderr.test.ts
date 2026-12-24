import { describe, expect, it } from "vitest";
import { Bash } from "../Bash.js";

describe("a nested command whose stderr is scrubbed", () => {
  it.each([
    [
      "bash -c 'cat /workspace/nope'; echo after",
      "cat: <path>: No such file or directory\n",
    ],
    [
      "bash -c 'printf \"one\\n  at home\\ntwo\\n\" >&2'; echo after",
      "one\ntwo\n",
    ],
    [
      "bash -c \"bash -c 'cat /workspace/nope'\"; echo after",
      "cat: <path>: No such file or directory\n",
    ],
    [
      "echo x | xargs -I {} cat /workspace/{}; echo after",
      "cat: <path>: No such file or directory\n",
    ],
    [
      "find /workspace/nope; echo after",
      "find: <path>: No such file or directory\n",
    ],
  ])("does not end the script: %s", async (command, stderr) => {
    const result = await new Bash().exec(command);
    expect(result.stderr).toBe(stderr);
    expect(result.stdout).toBe("after\n");
    expect(result.exitCode).toBe(0);
  });
});
