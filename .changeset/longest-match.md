---
"just-bash": patch
---

`sed`, `grep`, `awk`, `expr`, `[[ =~ ]]` and `${x/@(...)/}` take the longest of the alternatives that match, as POSIX asks, not the first
