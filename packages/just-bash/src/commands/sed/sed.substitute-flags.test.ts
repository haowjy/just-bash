import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// Expected output recorded from debian:bookworm
describe("sed s command flags", () => {
  const files = { "/in.txt": "a a a a\nb a\nc\n" };

  it.each([
    [
      "replaces from the second match on with 2g",
      "sed 's/a/X/2g' in.txt",
      "a X X X\nb a\nc\n",
    ],
    [
      "replaces from the second match on with g2",
      "sed 's/a/X/g2' in.txt",
      "a X X X\nb a\nc\n",
    ],
    [
      "replaces only the third match",
      "sed 's/a/X/3' in.txt",
      "a a X a\nb a\nc\n",
    ],
    [
      "prints with p only when the numbered match exists",
      "sed -n 's/a/X/2p' in.txt",
      "a X a a\n",
    ],
    [
      "branches with t only when the numbered match exists",
      "sed 's/a/X/2;t;s/$/!/' in.txt",
      "a X a a\nb a!\nc!\n",
    ],
    [
      "clears the flag when T does not branch",
      "sed 's/b/B/;T;t x;s/$/!/;b;:x;s/$/?/' in.txt",
      "a a a a\nB a!\nc\n",
    ],
    [
      "counts empty matches",
      "echo abc | sed 's/x*/-/2;s/x*/+/3g'",
      "a-+b+c+\n",
    ],
    [
      "does not count an empty match after another match",
      "echo baaac | sed 's/a*/x/2;s/a*/y/g'",
      "ybyxycy\n",
    ],
    [
      "matches ^ and $ around newlines with M",
      "sed 'N;N;s/^/> /Mg;s/$/./gM' in.txt",
      "> a a a a.\n> b a.\n> c.\n",
    ],
    [
      "writes only changed lines with w",
      "sed -n 's/b/B/w out.txt' in.txt; cat out.txt",
      "B a\n",
    ],
    [
      "prints and writes with pw",
      "sed -n 's/a/X/2gpw out.txt' in.txt; cat out.txt",
      "a X X X\na X X X\n",
    ],
  ])("%s", async (_name, command, stdout) => {
    const env = new Bash({ files, cwd: "/" });
    const result = await env.exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });

  it("does not split a character with an empty match", async () => {
    const result = await new Bash().exec("echo 'x😀y' | sed 's/z*/-/g'");
    expect(result.stdout).toBe("-x-😀-y-\n");
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });

  it.each([
    ["s/a/b/x", "invalid command: unknown option to `s'"],
    ["s/a/b/gig", "multiple `g' options to `s' command"],
    ["s/a/b/pgp", "multiple `p' options to `s' command"],
    ["s/a/b/2g3", "multiple number options to `s' command"],
    ["s/a/b/0", "number option to `s' command may not be zero"],
  ])("rejects %s", async (script, error) => {
    const result = await new Bash().exec(`echo a | sed '${script}'`);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe(`sed: ${error}\n`);
    expect(result.exitCode).toBe(1);
  });
});
