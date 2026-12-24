import { describe, expect, it } from "vitest";
import { Bash } from "../Bash.js";

// Expected output recorded from debian:bookworm
describe("words with letters outside ASCII", () => {
  const files = { "/in.txt": "Ana met Anaïs. Élan—naïve—über, São’s “Zoë”!\n" };

  it.each([
    [
      "sees no word edge inside an accented word",
      "sed 's/\\bAna\\b/Eva/g' in.txt",
      "Eva met Anaïs. Élan—naïve—über, São’s “Zoë”!\n",
    ],
    [
      "replaces a whole word before an accented one",
      "sed 's/\\<Ana\\>/Eva/g' in.txt",
      "Eva met Anaïs. Élan—naïve—über, São’s “Zoë”!\n",
    ],
    [
      "finds a word that starts with an accent",
      "sed 's/\\bÉlan\\b/Elan/' in.txt",
      "Ana met Anaïs. Elan—naïve—über, São’s “Zoë”!\n",
    ],
    [
      "matches accented letters with \\w",
      "sed 's/\\w\\+/<&>/g' in.txt",
      "<Ana> <met> <Anaïs>. <Élan>—<naïve>—<über>, <São>’<s> “<Zoë>”!\n",
    ],
    [
      "matches the rest with \\W",
      "sed 's/\\W\\+/_/g' in.txt",
      "Ana_met_Anaïs_Élan_naïve_über_São_s_Zoë_\n",
    ],
    [
      "capitalizes words with accents",
      "sed -E 's/\\b(\\w)(\\w*)/\\u\\1\\2/g' in.txt",
      "Ana Met Anaïs. Élan—Naïve—Über, São’S “Zoë”!\n",
    ],
    [
      "matches accented letters with [[:alpha:]]",
      "sed 's/[[:alpha:]]\\+/<&>/g' in.txt",
      "<Ana> <met> <Anaïs>. <Élan>—<naïve>—<über>, <São>’<s> “<Zoë>”!\n",
    ],
    [
      "matches accented letters with [[:alpha:]] and -E",
      "sed -E 's/[[:alpha:]]+/<&>/g' in.txt",
      "<Ana> <met> <Anaïs>. <Élan>—<naïve>—<über>, <São>’<s> “<Zoë>”!\n",
    ],
    [
      "breaks a line before an accented capital with -E",
      "sed -E 's/\\. ([[:upper:]])/.\\n\\1/' in.txt",
      "Ana met Anaïs.\nÉlan—naïve—über, São’s “Zoë”!\n",
    ],
    [
      "matches accented capitals with [[:upper:]]",
      "sed 's/[[:upper:]]/<&>/g' in.txt",
      "<A>na met <A>naïs. <É>lan—naïve—über, <S>ão’s “<Z>oë”!\n",
    ],
    [
      "matches accented small letters with [[:lower:]]",
      "sed 's/[^[:lower:]]//g' in.txt",
      "nametnaïslannaïveüberãosoë\n",
    ],
    [
      "matches dashes and curly quotes with [[:punct:]]",
      "sed 's/[[:punct:]]//g' in.txt",
      "Ana met Anaïs Élannaïveüber Sãos Zoë\n",
    ],
    [
      "compares accented letters without case",
      "sed 's/\\bZOË\\b/x/I' in.txt",
      "Ana met Anaïs. Élan—naïve—über, São’s “x”!\n",
    ],
    [
      "sees a word edge beside a letter outside the basic plane",
      "echo 'a𠮷 a' | sed 's/\\ba\\b/X/g'",
      "a𠮷 X\n",
    ],
    ["matches whole words with grep -w", "grep -ow Ana in.txt", "Ana\n"],
    [
      "matches words with grep -o",
      "grep -oE '\\w+' in.txt",
      "Ana\nmet\nAnaïs\nÉlan\nnaïve\nüber\nSão\ns\nZoë\n",
    ],
    [
      "finds no accented word with grep -w",
      "grep -cw Zo in.txt || true",
      "0\n",
    ],
    [
      "matches classes in grep",
      "grep -oE '[[:upper:]][[:lower:]]+' in.txt",
      "Ana\nAnaïs\nÉlan\nSão\nZoë\n",
    ],
    [
      "matches a class with =~",
      "[[ Zoë =~ ^[[:alpha:]]+$ ]] && echo yes",
      "yes\n",
    ],
    [
      "matches a class in a glob",
      "[[ Élan == [[:upper:]]* ]] && echo yes",
      "yes\n",
    ],
    [
      "removes a class in an expansion",
      "w='“Zoë”'; echo \"${w//[[:punct:]]/}\"",
      "Zoë\n",
    ],
  ])("%s", async (_name, command, stdout) => {
    const env = new Bash({ files, cwd: "/" });
    const result = await env.exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });

  // awk in Debian works on bytes, so these are what gawk prints
  it.each([
    [
      "a regex in a string",
      `awk '{gsub("[[:alpha:]]+", "x")}1' in.txt`,
      "x x x. x—x—x, x’x “x”!\n",
    ],
    [
      "a separator",
      "echo '1ë2É3' | awk -F'[[:alpha:]]' '{print $1, $2, $3}'",
      "1 2 3\n",
    ],
  ])("matches accented letters in awk in %s", async (_name, command, stdout) => {
    const env = new Bash({ files, cwd: "/" });
    expect((await env.exec(command)).stdout).toBe(stdout);
  });
});
