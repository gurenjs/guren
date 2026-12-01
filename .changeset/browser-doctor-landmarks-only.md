---
"@guren/cli": minor
---

`guren browser:doctor --landmarks-only` checks a deployed app (RFC 0040 §9). It judges each feature's landmark page alone and reads no runtime errors, since a production app has no collector, so a run can pass there. It takes any credential-free http or https origin rather than a loopback one, refuses a landmark path that resolves to another host, a body that is not `text/html` or larger than 5 MB, and `--evidence` beside the flag, and the text and JSON reports say that server errors were not counted (`landmarksOnly: true`).
