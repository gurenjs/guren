---
'@guren/cli': patch
---

`guren check --ci` now ends a failed run by listing the findings that failed it. A warning that is not advisory gates the run, so the totals line could read "0 failures" on a run that exited 1 without saying why.
