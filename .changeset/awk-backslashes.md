---
"just-bash": patch
---

`awk` keeps the backslashes that `sub` and `gsub` should keep, and reads escapes in strings, `-v` and `-F` by the same rules
