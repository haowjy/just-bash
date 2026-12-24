import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// Expected output recorded from debian:bookworm with LC_ALL=C.UTF-8
describe("read and mapfile with text that is not ASCII", () => {
  it.each([
    [`printf '“Hi” — é鳥😀\\n' | { read -r x; echo "$x"; }`, "“Hi” — é鳥😀\n"],
    [
      `printf 'é—鳥😀z\\n' | { read -r -n 2 x; read -r y; echo "$x|$y"; }`,
      "é—|鳥😀z\n",
    ],
    [
      `printf 'é—\\n鳥😀z\\n' | { read -r -N 4 x; read -r y; echo "$x|$y"; }`,
      "é—\n鳥|😀z\n",
    ],
    [
      `printf 'é\\\\—\\\\é鳥\\n' | { read -n 3 x; read y; echo "$x|$y"; }`,
      "é—é|鳥\n",
    ],
    [`printf 'é' | { read -r -N 2 x; echo "$?|$x"; }`, "1|é\n"],
    [`printf 'é' | { read -r -n 2 x; echo "$?|$x"; }`, "1|é\n"],
    [`printf 'é—鳥\\nb\\n' | { read -r x; echo "\${#x}"; cat; }`, "3\nb\n"],
    [`printf 'é，ñ 鳥\\n' | { read -r a b; echo "$a|$b"; }`, "é，ñ|鳥\n"],
    [`printf 'é—ñ\\n' | { IFS=— read -r a b; echo "$a|$b"; }`, "é|ñ\n"],
    [
      `printf 'é;ñ;鳥' | { read -r -d ';' a; read -r -d ';' b; read -r -d '' c; echo "$a|$b|$c"; }`,
      "é|ñ|鳥\n",
    ],
    [
      `printf 'é ñ 鳥\\n' | { read -r -a a; echo "\${#a[@]} \${a[2]}"; }`,
      "3 鳥\n",
    ],
    [`printf 'a\\\\é—b\\n' | { read a; echo "$a"; }`, "aé—b\n"],
    [
      `printf 'é—鳥\\nñ\\n' | { mapfile -t a; echo "\${#a[@]} \${#a[0]} \${a[0]} \${a[1]}"; }`,
      "2 3 é—鳥 ñ\n",
    ],
    [`printf 'é;ñ;鳥' | { mapfile -t -d ';' a; echo "\${a[*]}"; }`, "é ñ 鳥\n"],
    [
      `printf 'caf\\351\\n“ok”\\n' | { mapfile -t a; echo "\${a[1]}"; }`,
      "“ok”\n",
    ],
  ])("%s", async (command, stdout) => {
    const result = await new Bash().exec(command);
    expect(result.stderr).toBe("");
    expect(result.stdout).toBe(stdout);
  });

  // bash compares single bytes here and leaves half a character behind
  it.each([
    [`printf 'é—ñ\\n' | { read -r -d — a; read -r b; echo "$a|$b"; }`, "é|ñ\n"],
    [
      `printf 'é—ñ\\n' | { mapfile -t -d — a; echo "\${a[0]}|\${a[1]}"; }`,
      "é|ñ\n\n",
    ],
    [
      `printf 'é\\\\—ñ—z\\n' | { read -d — a; read b; echo "$a|$b"; }`,
      "é—ñ|z\n",
    ],
  ])("takes the whole character as the delimiter: %s", async (command, stdout) => {
    const result = await new Bash().exec(command);
    expect(result.stderr).toBe("");
    expect(result.stdout).toBe(stdout);
  });
});
