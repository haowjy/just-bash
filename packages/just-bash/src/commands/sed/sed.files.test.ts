import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// Expected output recorded from debian:bookworm
describe("sed files", () => {
  const files = {
    "/a.txt": "one\ntwo\n",
    "/b.txt": "three\nfour\n",
    "/nums.txt": "1\n2\n3\n",
    "/old.txt": "old\n",
  };

  it.each([
    [
      "empties the file of w when nothing matches",
      "sed -n '/zz/w old.txt' a.txt; cat old.txt; echo end",
      "end\n",
    ],
    [
      "empties the file of a nested s///w when nothing matches",
      "sed -n '/one/{/two/{s/t/T/w old.txt\n}}' a.txt; cat old.txt; echo end",
      "end\n",
    ],
    [
      "keeps the file of w open across files with -i",
      "sed -i 'w out.txt' a.txt b.txt; cat out.txt",
      "one\ntwo\nthree\nfour\n",
    ],
    [
      "starts an R file again for each file with -i",
      "sed -i 'R nums.txt' a.txt b.txt; cat a.txt b.txt",
      "one\n1\ntwo\n2\nthree\n1\nfour\n2\n",
    ],
    [
      "prints with w /dev/stdout in order",
      "sed 's/o/0/w /dev/stdout' a.txt",
      "0ne\n0ne\ntw0\ntw0\n",
    ],
    [
      "prints to the terminal with w /dev/stdout and -i",
      "sed -i 's/one/1/w /dev/stdout' a.txt; cat a.txt",
      "1\n1\ntwo\n",
    ],
    [
      "writes to /dev/stderr",
      "sed -n 'w /dev/stderr' a.txt 2>&1",
      "one\ntwo\n",
    ],
    [
      "leaves the other files alone after q with -i",
      "sed -i 1q a.txt b.txt; cat a.txt b.txt",
      "one\nthree\nfour\n",
    ],
    [
      "goes on to the next file when N finds no next line with -i",
      "sed -i 'N;s/\\n/ /' nums.txt a.txt; cat nums.txt a.txt",
      "1 2\n3\none two\n",
    ],
    [
      "goes on to the next file when n finds no next line with -s",
      "sed -s 'n;d' nums.txt a.txt",
      "1\n3\none\n",
    ],
    [
      "prints the name of each input file with F",
      "echo x | sed -n 'F;$=' a.txt - b.txt",
      "a.txt\na.txt\n-\nb.txt\nb.txt\n5\n",
    ],
    [
      "prints the name of the standard input with F",
      "echo x | sed F",
      "-\nx\n",
    ],
    [
      "prints the name of a file edited with -i",
      "sed -i 1F a.txt; cat a.txt",
      "a.txt\none\ntwo\n",
    ],
    [
      "ends the last line of a file that has no newline",
      "printf 'no newline' >c.txt; sed '$s/$/!/' c.txt a.txt",
      "no newline\none\ntwo!\n",
    ],
  ])("%s", async (_name, command, stdout) => {
    const env = new Bash({ files, cwd: "/" });
    const result = await env.exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });

  it("goes on with the other files when one is missing", async () => {
    const env = new Bash({ files, cwd: "/" });
    const result = await env.exec(
      "sed -i s/o/0/ a.txt no.txt b.txt; echo $?; cat a.txt b.txt",
    );
    expect(result.stdout).toBe("2\n0ne\ntw0\nthree\nf0ur\n");
    expect(result.stderr).toBe(
      "sed: can't read no.txt: No such file or directory\n",
    );
    expect(result.exitCode).toBe(0);
  });

  it("stops at a directory", async () => {
    const env = new Bash({ files, cwd: "/" });
    const result = await env.exec(
      "mkdir d; sed -i s/o/0/ a.txt d b.txt; echo $?; sed -n p a.txt d b.txt; echo $?; cat b.txt",
    );
    expect(result.stdout).toBe("4\n0ne\ntw0\n4\nthree\nfour\n");
    expect(result.stderr).toBe(
      "sed: couldn't edit d: not a regular file\nsed: read error on d: Is a directory\n",
    );
  });
});
