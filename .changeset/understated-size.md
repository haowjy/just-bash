---
"just-bash": patch
---

`rg`, `gzip` and `split` read a file that is longer than its `stat` size, and count what they read against the limits
