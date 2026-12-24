import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// Expected output recorded from debian:bookworm
describe("awk separators and records", () => {
  const files = {
    "/n1.txt": "1\n2\n3\n",
    "/n2.txt": "4\n5\n",
    "/para.txt": "\n\none a\none b\n\n\n\ntwo a\ntwo b\n\n",
    "/pipe.txt": "a|b|c\nd|e|f\n",
    "/blanks.txt": "  a\t b c  \n",
    "/semi.txt": "a;b;c",
  };

  it.each([
    [
      "uses -v FS and -v OFS",
      "awk -v FS='|' -v OFS=' / ' '{$1=$1}1' pipe.txt",
      "a / b / c\nd / e / f\n",
    ],
    ["uses -v ORS", "awk -v ORS='\\n\\n' 1 n2.txt", "4\n\n5\n\n"],
    [
      "takes a one-character FS literally",
      "awk 'BEGIN{FS=\"|\"}{print $2}' pipe.txt",
      "b\ne\n",
    ],
    [
      "takes -F '^' and -F . literally",
      "echo 'a^b.c' | awk -F'^' '{print $2}'; echo 'a^b.c' | awk -F. '{print $2}'",
      "b.c\nc\n",
    ],
    [
      "takes a longer FS as a regex",
      "awk -F'[|]b[|]' '{print $2}' pipe.txt",
      "c\n\n",
    ],
    [
      "splits by default on spaces, tabs and newlines only",
      "awk '{print NF; print $2}' blanks.txt",
      "2\nb c\n",
    ],
    [
      "reads paragraphs with an empty RS",
      'awk -v RS= \'{print NR ":" $0 ":" NF}\' para.txt',
      "1:one a\none b:4\n2:two a\ntwo b:4\n",
    ],
    [
      "reads the lines of a paragraph as fields",
      'awk \'BEGIN{RS="";FS="\\n"}{print NF, $2}\' para.txt',
      "2 one b\n2 two b\n",
    ],
    [
      "splits records at one character",
      "awk -v RS=';' '{print NR, $0}' semi.txt",
      "1 a\n2 b\n3 c\n",
    ],
    [
      "takes a one-character RS literally",
      "awk -v RS='|' '{print NR \":\" $0}' pipe.txt",
      "1:a\n2:b\n3:c\nd\n4:e\n5:f\n\n",
    ],
    [
      "takes a longer RS as a regex",
      "printf 'a1b22c' | awk -v RS='[0-9]+' '{print NR, $0}'",
      "1 a\n2 b\n3 c\n",
    ],
    [
      "uses a changed RS from the next record on",
      'awk \'NR==1{RS=""} {print NR ":" $0}\' n1.txt',
      "1:1\n2:2\n3\n",
    ],
    [
      "changes RS while reading lines",
      "printf 'a;b\\nc;d\\n' | awk '{print NR \":\" $0; RS=\";\"}'",
      "1:a;b\n2:c\n3:d\n\n",
    ],
    [
      "reads files with getline by RS",
      'awk \'BEGIN{RS="";while((getline l < "para.txt")>0) print ++n ":" l}\'',
      "1:one a\none b\n2:two a\ntwo b\n",
    ],
    [
      "reads commands with getline by RS",
      'awk \'BEGIN{RS=";";while(("cat semi.txt" | getline l)>0) print ++n ":" l}\'',
      "1:a\n2:b\n3:c\n",
    ],
    [
      "reads the main input with getline by RS",
      "awk -v RS= '{getline l; print NR \":\" l}' para.txt",
      "2:two a\ntwo b\n",
    ],
    [
      "reads the main input with getline in BEGIN",
      "awk 'BEGIN{while((getline l)>0) print FILENAME, FNR, l}' n1.txt n2.txt",
      "n1.txt 1 1\nn1.txt 2 2\nn1.txt 3 3\nn2.txt 1 4\nn2.txt 2 5\n",
    ],
    [
      "continues getline in the next file",
      "awk '{getline; print NR, FNR, FILENAME, $0}' n1.txt n2.txt",
      "2 2 n1.txt 2\n4 1 n2.txt 4\n5 2 n2.txt 5\n",
    ],
    [
      "assigns variables between files",
      "awk '{print v, $0} END{print v}' v=1 n1.txt v=2 n2.txt v=3",
      "1 1\n1 2\n1 3\n2 4\n2 5\n3\n",
    ],
    [
      "reads standard input after assignments only",
      "echo a,b | awk '{print $2}' FS=,",
      "b\n",
    ],
    [
      "reads standard input at -",
      "echo x | awk '{print FILENAME, $0}' n2.txt -",
      "n2.txt 4\nn2.txt 5\n- x\n",
    ],
    [
      "splits a string on one space like FS",
      'awk \'BEGIN{n=split("  a  b ", x, " "); print n, x[1]}\'',
      "2 a\n",
    ],
    [
      "splits a string on / / at every space",
      "awk 'BEGIN{print split(\" a b \", x, / /)}'",
      "4\n",
    ],
    [
      "splits a string on a longer separator as a regex",
      'awk \'BEGIN{n=split("a1b22c", x, "[0-9]+"); print n, x[3]}\'',
      "3 c\n",
    ],
    [
      "splits a string on . and | literally",
      'awk \'BEGIN{print split("a.b|c", x, "."), split("a.b|c", x, "|")}\'',
      "2 2\n",
    ],
    [
      "finds nothing in an empty string",
      'awk \'BEGIN{print split("", x), split("", x, ",")}\'',
      "0 0\n",
    ],
  ])("%s", async (_name, command, stdout) => {
    const env = new Bash({ files, cwd: "/" });
    const result = await env.exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });
});
