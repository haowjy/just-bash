import { describe, expect, it } from "vitest";
import { Bash } from "../Bash.js";
import { InMemoryFs } from "../fs/in-memory-fs/in-memory-fs.js";
import type { FsStat } from "../fs/interface.js";
import type { ExecutionLimits } from "../limits.js";

/** Renders files as they are read, so `stat` only estimates their size. */
class RenderedFs extends InMemoryFs {
  override async stat(path: string): Promise<FsStat> {
    const stat = await super.stat(path);
    return stat.isFile ? { ...stat, size: 1 } : stat;
  }
}

function shell(executionLimits?: ExecutionLimits): Bash {
  return new Bash({
    cwd: "/w",
    fs: new RenderedFs({
      "/w/a.md": "one\ntwo é\n",
      "/w/patterns": "two\n",
      "/w/big.md": "x".repeat(5000),
    }),
    executionLimits,
  });
}

describe("a file longer than its stat size", () => {
  it.each([
    ["rg two a.md", "two é\n"],
    ["rg -f patterns a.md", "two é\n"],
    ["gzip -c a.md | gunzip", "one\ntwo é\n"],
    ["gzip -k a.md; rg -z two a.md.gz", "two é\n"],
    ["gzip a.md; gunzip -c a.md.gz", "one\ntwo é\n"],
    ["split -l 1 a.md; cat xaa xab", "one\ntwo é\n"],
  ])("is read whole: %s", async (command, stdout) => {
    const result = await shell().exec(command);
    expect(result.stderr).toBe("");
    expect(result.stdout).toBe(stdout);
    expect(result.exitCode).toBe(0);
  });

  it.each([
    ["rg x big.md", "rg"],
    ["rg -f big.md a.md", "rg"],
    ["split big.md", "split"],
    ["gzip -c big.md", "gzip"],
  ])("counts against the memory limit: %s", async (command, name) => {
    const result = await shell({ maxLiveBytes: 4000 }).exec(command);
    expect(result.stderr).toBe(
      `bash: ${name}: live byte limit exceeded (4000 bytes)\n`,
    );
    expect(result.exitCode).toBe(126);
  });

  it.each([
    ["rg x big.md", "rg"],
    ["rg -f big.md a.md", "rg"],
    ["split big.md", "split"],
    ["gzip -c big.md", "gzip"],
  ])("counts against the input limit: %s", async (command, name) => {
    const result = await shell({ maxInputBytes: 4000 }).exec(command);
    expect(result.stderr).toBe(
      `bash: ${name}: aggregate input size limit exceeded (4000 bytes)\n`,
    );
    expect(result.exitCode).toBe(126);
  });
});
