import { describe, expect, it } from "vitest";
import { Bash } from "../Bash.js";

// Expected output recorded from debian:bookworm
describe("the longest of the alternatives that match", () => {
  it.each([
    ["echo 'Mara Voss ran' | sed -E 's/Mara|Mara Voss/Lena/'", "Lena ran\n"],
    ["echo 'a -- b' | sed 's/-\\|--/—/g'", "a — b\n"],
    ["echo '“a” “b”' | sed -E 's/“.*?”/X/'", "X\n"],
    ["echo then | grep -oE 'the|then'", "then\n"],
    ["echo then | grep -oF -e the -e then", "then\n"],
    ["echo then | awk '{ sub(/the|then/, \"-\"); print }'", "-\n"],
    ["echo then | awk '{ match($0, \"the|then\"); print RLENGTH }'", "4\n"],
    ["echo 1xx2 | awk -F 'x|xx' '{ print $2 }'", "2\n"],
    ["expr then : 'the\\|then'", "4\n"],
    ["[[ then =~ the|then ]]; echo $BASH_REMATCH", "then\n"],
    [
      "shopt -s extglob; x=then; echo ${x/@(the|then)/-} ${x##@(t|th)}",
      "- en\n",
    ],
    [
      'shopt -s extglob; a=(then); echo ${a[@]/@(the|then)/-} "${a[@]/@(the|then)/-}"',
      "- -\n",
    ],
    ['shopt -s extglob; set -- then; echo "${@/@(the|then)/-}"', "-\n"],
    ["echo then | grep -oP 'the|then'", "the\n"],
  ])("%s", async (command, stdout) => {
    const result = await new Bash().exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });
});
