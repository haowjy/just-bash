import { describe, expect, it } from "vitest";
import { Bash } from "../../Bash.js";

// Expected output recorded from debian:bookworm
describe("awk array references", () => {
  const files = { "/in.txt": "a b a\nc a\n" };

  it.each([
    [
      "counts the elements with length",
      "awk '{for (i = 1; i <= NF; i++) seen[$i]++} END{print length(seen); delete seen[\"a\"]; print length(seen)}' in.txt",
      "3\n2\n",
    ],
    [
      "counts the elements of a parameter with split and length",
      'awk \'function n(list){split("x y z", list, " "); print list[3]} BEGIN{n(w); print length(w), w[1]}\'',
      "z\n3 x\n",
    ],
    [
      "creates an element that is only referenced",
      "awk '{s[$1]} END{for (w in s) n++; print n}' in.txt",
      "2\n",
    ],
    [
      "creates an element that is compared",
      'awk \'BEGIN{if (s["x"] == "") print ("x" in s), length(s)}\'',
      "1 1\n",
    ],
    [
      "does not create an element for in",
      "awk 'BEGIN{print (\"x\" in s), length(s)}'",
      "0 0\n",
    ],
    [
      "loops over an array parameter",
      "awk 'function show(list,  k){for (k in list) print k, list[k]} BEGIN{s[\"one\"] = 1; show(s)}'",
      "one 1\n",
    ],
    [
      "passes an array through a recursive function",
      "awk 'function fill(list, i){list[i] = i * i; if (i < 3) fill(list, i + 1)} BEGIN{fill(s, 1); print length(s), s[3]}'",
      "3 9\n",
    ],
    [
      "sorts an array in a recursive function",
      'awk \'function sort(a, l, r,  i, m, t){if (l >= r) return; m = l; for (i = l + 1; i <= r; i++) if (a[i] < a[l]) {t = a[++m]; a[m] = a[i]; a[i] = t} t = a[l]; a[l] = a[m]; a[m] = t; sort(a, l, m - 1); sort(a, m + 1, r)} BEGIN{n = split("d b e a c", w, " "); sort(w, 1, n); for (i = 1; i <= n; i++) printf "%s ", w[i]; print ""}\'',
      "a b c d e \n",
    ],
    [
      "keeps arguments apart when a call swaps names",
      "awk 'function f(a, b){a[\"x\"]; print length(a), length(b)} function g(a, b){f(b, a)} BEGIN{g(p, q); print length(p), length(q)}'",
      "1 0\n0 1\n",
    ],
    [
      "swaps scalar arguments with the same names",
      "awk 'function f(a, b){print a, b} function g(a, b){f(b, a)} BEGIN{g(1, 2)}'",
      "2 1\n",
    ],
    [
      "starts with an empty local array in every call",
      "awk 'function f(k,  seen){seen[k]; return length(seen)} BEGIN{print f(1), f(2), f(3)}'",
      "1 1 1\n",
    ],
    [
      "gives each level of recursion its own local array",
      "awk 'function f(n,  seen){seen[n]; if (n > 0) f(n - 1); print n, length(seen)} BEGIN{f(2)}'",
      "0 1\n1 1\n2 1\n",
    ],
    [
      "counts ARGV and loops over ENVIRON",
      "X=1 awk 'BEGIN{for (k in ENVIRON) if (k == \"X\") print ENVIRON[k], length(ARGV)}' in.txt",
      "1 2\n",
    ],
  ])("%s", async (_name, command, stdout) => {
    const env = new Bash({ files, cwd: "/" });
    const result = await env.exec(command);
    expect(result.stdout).toBe(stdout);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });
});
