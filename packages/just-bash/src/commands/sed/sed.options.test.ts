import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// Expected output recorded from debian:bookworm
describe("sed options", () => {
  const files = {
    "/a.txt": "A\nb\n",
    "/c.txt": "c\nd\n",
    "/sub.sed": "s/A/B/\n",
    "/add.sed": "1a\\\n",
    "/quiet.sed": "#n\n1p\n",
  };

  it.each([
    [
      "runs -f and -e scripts in the order given",
      "sed -f sub.sed -e 's/B/C/' a.txt; sed -e 's/B/C/' -f sub.sed a.txt",
      "C\nb\nB\nb\n",
    ],
    [
      "adds an empty line for a\\ at the end of a script file",
      "sed -f add.sed a.txt",
      "A\n\nb\n",
    ],
    [
      "ends the text of a\\ with its script file",
      "sed -n -f add.sed -e 2p a.txt",
      "\nb\n",
    ],
    [
      "takes #n from the first script file",
      "sed -f quiet.sed -e 2p a.txt",
      "A\nb\n",
    ],
    ["takes a script after the input file", "sed a.txt -e s/A/B/", "B\nb\n"],
    ["takes options after the input file", "sed s/A/B/p a.txt -n", "B\n"],
    [
      "takes a value attached to its option",
      "sed -es/A/B/ -nfquiet.sed a.txt",
      "B\n",
    ],
    [
      "takes long options with values",
      "sed --expression=s/A/B/ --file sub.sed --quiet --expression 1p a.txt",
      "B\n",
    ],
    ["stops reading options at --", "sed -n -- 1p a.txt", "A\n"],
    [
      "treats files on their own with -s",
      "sed -s -n '$p;1F' a.txt c.txt",
      "a.txt\nb\nc.txt\nd\n",
    ],
    [
      "edits the files in place with -ns",
      "sed -nsi 1p a.txt c.txt; cat a.txt c.txt",
      "A\nc\n",
    ],
  ])("%s", async (_name, command, stdout) => {
    const env = new Bash({ files, cwd: "/" });
    const result = await env.exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });

  it.each([
    ["-n -e", "option requires an argument -- 'e'"],
    ["--file", "option '--file' requires an argument"],
    ["-nq p", "invalid option -- 'q'"],
    ["--quiet=1 p", "unrecognized option '--quiet=1'"],
  ])("rejects %s", async (args, error) => {
    const result = await new Bash().exec(`echo a | sed ${args}`);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe(`sed: ${error}\n`);
    expect(result.exitCode).toBe(1);
  });
});
