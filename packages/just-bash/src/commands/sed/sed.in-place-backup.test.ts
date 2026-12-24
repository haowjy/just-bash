import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// Expected output recorded from debian:bookworm
describe("sed in-place backups", () => {
  const files = { "/a.txt": "A\nb\n", "/c.txt": "c\n" };

  it.each([
    [
      "keeps a backup with -i.bak",
      "sed -i.bak s/A/X/ a.txt c.txt; cat a.txt a.txt.bak c.txt c.txt.bak",
      "X\nb\nA\nb\nc\nc\n",
    ],
    [
      "keeps a backup with --in-place=.bak",
      "sed --in-place=.bak s/A/X/ a.txt; cat a.txt a.txt.bak",
      "X\nb\nA\nb\n",
    ],
    [
      "keeps a backup with -ni.bak",
      "sed -ni.bak 1p a.txt; cat a.txt a.txt.bak",
      "A\nA\nb\n",
    ],
    [
      "takes letters after -i as the suffix",
      "sed -iE s/A/X/ a.txt; cat a.txt a.txtE",
      "X\nb\nA\nb\n",
    ],
    [
      "puts the file name in place of *",
      "mkdir old; sed -i'old/*.1' s/A/X/ a.txt; cat a.txt old/a.txt.1",
      "X\nb\nA\nb\n",
    ],
    [
      "replaces an earlier backup",
      "sed -i.bak s/A/X/ a.txt; sed -i.bak s/X/Y/ a.txt; cat a.txt a.txt.bak",
      "Y\nb\nX\nb\n",
    ],
    [
      "keeps the backup of a file in another directory beside it",
      "mkdir d; mv a.txt d; sed -i.bak s/A/X/ d/a.txt; ls d",
      "a.txt\na.txt.bak\n",
    ],
    [
      "keeps no backup without a suffix",
      "sed -i s/A/X/ a.txt; ls | grep txt",
      "a.txt\nc.txt\n",
    ],
  ])("%s", async (_name, command, stdout) => {
    const env = new Bash({ files, cwd: "/" });
    const result = await env.exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });

  it("leaves the file alone when the backup can't be written", async () => {
    const env = new Bash({ files, cwd: "/" });
    const result = await env.exec(
      "mkdir a.txt.d; touch a.txt.d/x; sed -i.d s/A/X/ a.txt",
    );
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe("sed: couldn't write a.txt\n");
    expect(result.exitCode).toBe(4);
    expect(await env.readFile("/a.txt")).toBe("A\nb\n");
  });
});
