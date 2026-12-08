---
"@guren/cli": patch
---

`guren check`, `guren audit` and the edit hook parse each source file fewer times per run: a file read only for its text is no longer parsed, and the spec views and the deploy-runtime scan reuse the parses the other checks already made. Output is unchanged.
