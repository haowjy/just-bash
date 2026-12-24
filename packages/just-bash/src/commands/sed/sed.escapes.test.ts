import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// Expected output recorded from debian:bookworm
describe("sed text and escapes", () => {
  const files = {
    "/in.txt": "one\ntwo\n",
    "/open.txt": "one\ntwo",
    "/sym.txt": "a.b^c*d[e]\\f&g$h\n",
    "/tab.txt": "a\tb\n",
    "/utf.txt": "café – thé\n",
    "/case.txt": "hello big WORLD\n",
    "/s.sed": "1a\\\n  indented \\\n\\\n# kept\ns/two/2/\n",
  };

  it.each([
    ["adds an empty line", "printf 'x\\ny\\n' | sed '1a\\\n'", "x\n\ny\n"],
    [
      "adds two empty lines",
      "printf 'x\\ny\\n' | sed '1a\\\n\\\n'",
      "x\n\n\ny\n",
    ],
    [
      "drops the backslash in one-line a\\text",
      "sed '1a\\new' in.txt",
      "one\nnew\ntwo\n",
    ],
    [
      "drops only that backslash before an escape",
      "sed '1i\\tab' in.txt",
      "tab\none\ntwo\n",
    ],
    [
      "reads an escape after a\\",
      "sed '1i\\\\tTab' in.txt",
      "\tTab\none\ntwo\n",
    ],
    [
      "reads escapes in the text",
      "sed '1a x\\ty\\n\\x41\\o102\\d067' in.txt",
      "one\nx\ty\nABC\ntwo\n",
    ],
    [
      "drops the backslash of other escaped characters",
      "sed '1a a\\\\b \\q \\* \\\"x\\\"' in.txt",
      'one\na\\b q * "x"\ntwo\n',
    ],
    [
      "keeps blanks at the start of the next line",
      "sed '1a\\\n  two blanks' in.txt",
      "one\n  two blanks\ntwo\n",
    ],
    [
      "continues text after an escaped newline",
      "sed '1a\\\nfirst\\\n\\\nthird' in.txt",
      "one\nfirst\n\nthird\ntwo\n",
    ],
    [
      "drops a backslash at the end of the script",
      "sed '1a new\\' in.txt",
      "one\nnew\ntwo\n",
    ],
    ["prints an empty line for a\\\\", "sed '1a\\\\' in.txt", "one\n\ntwo\n"],
    [
      "continues text in the next -e",
      "sed -e '1a\\' -e '  new' -e 's/two/2/' in.txt",
      "one\n  new\n2\n",
    ],
    ["adds nothing with a\\ and no text", "sed '$a\\' in.txt", "one\ntwo\n"],
    [
      "adds the missing final newline with $a\\",
      "sed '$a\\' open.txt",
      "one\ntwo\n",
    ],
    [
      "reads a script file as written",
      "sed -f s.sed in.txt",
      "one\n  indented \n\n# kept\n2\n",
    ],
    [
      "keeps escaped backslashes in a replacement",
      "sed 's/o/\\\\n/;s/w/[\\\\\\\\]/;s/n/\\\\&/' in.txt",
      "\\\\nne\nt[\\\\]\\\\n\n",
    ],
    [
      "reads \\n after an escaped backslash as a newline",
      "sed 's/n/\\\\\\n/' in.txt",
      "o\\\ne\ntwo\n",
    ],
    [
      "reads numeric escapes in a replacement",
      "sed 's/one/\\x41\\o102\\d067/' in.txt",
      "ABC\ntwo\n",
    ],
    [
      "takes \\x26 in a replacement as a plain &",
      "sed 's/one/\\x26/' in.txt",
      "&\ntwo\n",
    ],
    [
      "joins the bytes of one character",
      "sed 's/\\xc3\\xa9/e/g;s/\\xe2\\x80\\x93/\\xe2\\x80\\x94/' utf.txt",
      "cafe — the\n",
    ],
    [
      "reads control escapes",
      "sed 's/\\x09/\\a\\f\\v\\cA/;s/b/\\t/' tab.txt",
      "a\u0007\f\u000b\u0001\t\n",
    ],
    [
      "reads a decoded character in a regex as if typed",
      "sed 's/\\x2e/X/;s/\\x5e/Y/' sym.txt",
      "YX.b^c*d[e]\\f&g$h\n",
    ],
    [
      "reads escapes inside brackets",
      "sed 's/[\\x62\\t]/X/g' tab.txt",
      "aXX\n",
    ],
    [
      "takes \\d without digits as a plain d",
      "sed 's/\\d/X/' sym.txt",
      "a.b^c*X[e]\\f&g$h\n",
    ],
    [
      "takes * at the start of a regex literally",
      "sed 's/*/X/' sym.txt",
      "a.b^cXd[e]\\f&g$h\n",
    ],
    [
      "takes * after \\(, \\| and ^ literally",
      "sed 's/c\\(*\\)/<\\1>/;s/zz\\|*>/Y/;s/^*a/Z/' sym.txt",
      "a.b^<Yd[e]\\f&g$h\n",
    ],
    [
      "anchors ^ and $ around \\|",
      "sed 's/^zz\\|^a/X/;s/h$\\|zz/Y/' sym.txt",
      "X.b^c*d[e]\\f&g$Y\n",
    ],
    [
      "takes ^ after a literal parenthesis literally",
      "echo 'f(^x' | sed 's/(^x/Y/'",
      "fY\n",
    ],
    [
      "changes the case of what follows",
      "sed 's/\\(.*\\) big \\(.*\\)/\\U\\1\\E big \\L\\2/' case.txt",
      "HELLO big world\n",
    ],
    [
      "changes the case of one letter",
      "sed 's/\\w*/\\u&/;s/WORLD/\\L\\u&/' case.txt",
      "Hello big World\n",
    ],
    [
      "applies \\u to the next text that is not empty",
      "sed 's/\\(x*\\)hello/\\u\\1&/' case.txt",
      "Hello big WORLD\n",
    ],
    [
      "changes the case of accented letters",
      "sed 's/.*/\\U&/' utf.txt",
      "CAFÉ – THÉ\n",
    ],
    ["reads escapes in y", "sed 'y/\\x61\\t\\//x\\n|/' tab.txt", "x\nb\n"],
  ])("%s", async (_name, command, stdout) => {
    const env = new Bash({ files, cwd: "/" });
    const result = await env.exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });
});
