import { describe, expect, it } from "vitest";
import { Bash } from "../Bash.js";

describe("text that is not ASCII in numbered descriptors", () => {
  it.each([
    ["exec 3< in; cat <&3 > out; cat out", "é—鳥\nñu\n"],
    ["exec 3< in; wc -c <&3", "13\n"],
    ["exec 3< in; grep ñ <&3", "ñu\n"],
    ["exec 3<<< 'é—鳥'; cat <&3 > out; cat out", "é—鳥\n"],
    ["exec {fd}<<< 'é—鳥'; wc -c <&$fd", "9\n"],
    ["wc -c 3<<E <&3\né—鳥\nE", "9\n"],
    ["exec 3<> in; read -u 3 x; echo ñö >&3; cat in", "é—鳥\nñö\n"],
    ["exec 3<> in; echo 'a—bcd' >&3; cat <&3; cat in", "\nñu\na—bcd\n\nñu\n"],
    ['while read -r -u 3 l; do echo "[$l]"; done 3< in', "[é—鳥]\n[ñu]\n"],
    ['exec 3< in; read -u 3 -d — x; read -u 3 y; echo "$x|$y"', "é|鳥\n"],
  ])("%s", async (command, stdout) => {
    const bash = new Bash({ cwd: "/w", files: { "/w/in": "é—鳥\nñu\n" } });
    const result = await bash.exec(command);
    expect(result.stderr).toBe("");
    expect(result.stdout.replace(/^ +/gm, "")).toBe(stdout);
  });
});
