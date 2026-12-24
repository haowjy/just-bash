import { describe, expect, it, vi } from "vitest";
import { Bash } from "../../Bash.js";
import { InMemoryFs } from "../../fs/in-memory-fs/in-memory-fs.js";

// Expected output recorded from debian:bookworm
describe("awk output files", () => {
  const files = { "/in.txt": "one\ntwo\nthree\n", "/old.txt": "old\n" };

  it.each([
    [
      "replaces a file with > and adds to it",
      "awk '{print > \"old.txt\"}' in.txt; cat old.txt",
      "one\ntwo\nthree\n",
    ],
    [
      "adds to a file with >>",
      "awk '{print >> \"old.txt\"}' in.txt; cat old.txt",
      "old\none\ntwo\nthree\n",
    ],
    [
      "splits the input into files",
      'awk \'{print toupper($0) > ($0 ".md"); printf "%d,", NR > "all.md"}\' in.txt; cat one.md two.md three.md all.md',
      "ONE\nTWO\nTHREE\n1,2,3,",
    ],
    [
      "starts the file again after close",
      'awk \'{print > "out.txt"; close("out.txt")}\' in.txt; cat out.txt',
      "three\n",
    ],
    [
      "keeps the file after close with >>",
      'awk \'{print >> "old.txt"; print close("old.txt")}\' in.txt; cat old.txt',
      "0\n0\n0\nold\none\ntwo\nthree\n",
    ],
    [
      "closes a file only by the name it was opened with",
      'awk \'{print > "./out.txt"} NR==2{print close("out.txt")}\' in.txt; cat out.txt',
      "-1\none\ntwo\nthree\n",
    ],
    [
      "reads back what it wrote",
      'awk \'{print > "out.txt"} END{close("out.txt"); while ((getline line < "out.txt") > 0) print "got", line}\' in.txt',
      "got one\ngot two\ngot three\n",
    ],
    [
      "reads a file again after close",
      'awk \'BEGIN{getline a < "in.txt"; close("in.txt"); getline b < "in.txt"; getline c < "in.txt"; print a, b, c}\'',
      "one one two\n",
    ],
    [
      "runs a command again after close",
      'awk \'BEGIN{"cat in.txt" | getline a; close("cat in.txt"); "cat in.txt" | getline b; print a, b}\'',
      "one one\n",
    ],
    [
      "lets a command read a file after close",
      'awk \'{print > "out.txt"} END{close("out.txt"); "wc -l < out.txt" | getline n; print n + 0}\' in.txt',
      "3\n",
    ],
    [
      "returns -1 when close has nothing to close",
      "awk 'BEGIN{print close(\"never\")}'",
      "-1\n",
    ],
    [
      "prints to /dev/stdout in order",
      'awk \'{print "a" $0; print "b" $0 > "/dev/stdout"}\' in.txt',
      "aone\nbone\natwo\nbtwo\nathree\nbthree\n",
    ],
    [
      "prints to /dev/stderr",
      "awk '{print > \"/dev/stderr\"}' in.txt 2>&1 >/dev/null",
      "one\ntwo\nthree\n",
    ],
    [
      "creates a file for an empty text",
      'awk \'BEGIN{printf "" > "new.txt"}\'; wc -c < new.txt',
      "0\n",
    ],
    [
      "keeps what was printed before exit",
      "awk '{print > \"out.txt\"; if (NR == 2) exit}' in.txt; cat out.txt",
      "one\ntwo\n",
    ],
  ])("%s", async (_name, command, stdout) => {
    const env = new Bash({ files, cwd: "/" });
    const result = await env.exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });

  it("writes each file once however often it is printed to", async () => {
    const fs = new InMemoryFs({ "/in.txt": "line\n".repeat(2000) });
    const write = vi.spyOn(fs, "writeFile");
    const append = vi.spyOn(fs, "appendFile");
    const env = new Bash({ fs, cwd: "/" });
    const result = await env.exec(
      'awk \'{print > "out.txt"; print >> "log.txt"}\' in.txt',
    );
    expect(result.stderr).toBe("");
    expect(await env.readFile("/out.txt")).toBe("line\n".repeat(2000));
    expect(await env.readFile("/log.txt")).toBe("line\n".repeat(2000));
    expect(write.mock.calls.length + append.mock.calls.length).toBe(2);
  });

  it("appends through a symbolic link", async () => {
    const env = new Bash({ files, cwd: "/" });
    const result = await env.exec(
      "ln -s old.txt link; awk '{print >> \"link\"}' in.txt; readlink link; cat old.txt",
    );
    expect(result.stdout).toBe("old.txt\nold\none\ntwo\nthree\n");
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });

  it("writes the other files when one can't be written", async () => {
    const env = new Bash({ files, cwd: "/" });
    const result = await env.exec(
      'mkdir dir; awk \'{print > "dir"; print > "out.txt"}\' in.txt; echo $?; cat out.txt',
    );
    expect(result.stdout).toBe("2\none\ntwo\nthree\n");
    expect(result.stderr).toContain("dir");
    expect(result.exitCode).toBe(0);
  });
});
