---
'@guren/cli': minor
---

Add `guren change:stats`, which counts what git and `docs/` give of the numbers RFC 0040 §11 names over a window: the reverts touching the app with the commit each one reverts, plans closed, waivers taken per plan, and lessons by status (the stable ones a check enforces, and those past their review date). `--since` and `--until` take ISO 8601 dates and default to the 30 days to now; what it could not read is listed rather than counted as zero. It writes nothing and runs no application code.
