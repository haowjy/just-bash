---
"just-bash": patch
---

`sed` creates the files of `w` even when nothing is written to them, keeps them open across files with `-i`, supports `w /dev/stdout` and `w /dev/stderr`, and goes on after a missing input file
