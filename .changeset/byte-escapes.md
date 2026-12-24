---
"just-bash": patch
---

`printf`, `echo -e` and `$'...'` decode the bytes of one character together, also when they are written in octal
