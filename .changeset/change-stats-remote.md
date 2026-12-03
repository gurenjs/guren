---
'@guren/cli': minor
---

`guren change:stats --remote` reads, through `gh`, the pull requests merged in the window with the change record of each head, its `lane:` label and its reviews. It prints the floor against the label, approvals by floor, holds by code, review rounds, the low lane, reverts by the reverted change's floor (a low one first) and RFC 0040's default bar for enforcing the low lane. The Dev Center's line page shows the same numbers.
