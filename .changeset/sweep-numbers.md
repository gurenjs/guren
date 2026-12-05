---
"@guren/cli": minor
---

`guren sweep --numbers` reads the previous calendar month with `change:stats --remote`, and with `--file` keeps the months in one pinned issue labelled `guren:sweep-numbers` (RFC 0040 §11): the low changes that were reverted first, then a row per month and the latest month in full. The `sweep.yml` workflow `guren add review` writes runs `sweep --file --numbers` with read access to pull requests and artifacts on the whole history, and `factory:status` reads a sweep without `--numbers` as `partial` at maintain.
