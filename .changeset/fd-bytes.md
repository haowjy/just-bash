---
"just-bash": patch
---

Input opened on a numbered descriptor keeps characters outside ASCII when a command reads it. Custom commands that read `ctx.fileDescriptors` now get bytes, as they do from `ctx.stdin`; decode them before treating them as text.
