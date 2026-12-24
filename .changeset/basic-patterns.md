---
"just-bash": patch
---

`grep` and `expr` read basic patterns the way `sed` does (`\+`, `\?`, `\{,n\}`, `$` before `\|`), a backslash and `!` between brackets are plain characters, and `(?i)` works in `grep -P` and `rg`
