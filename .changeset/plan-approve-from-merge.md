---
'@guren/cli': minor
---

`guren plan:approve --propose` puts a plan up for approval by merging its pull request (RFC 0040 §5): it runs every check `plan:approve` runs and writes `proposal.json` beside the plan in place of `approvals.json`, so the plan reads `proposed` and `plan:next` and the other gated commands refuse it until it is approved. After the merge, `guren plan:approve --from-merge` asks GitHub through `gh` whether the pull request that merged the proposal was approved on its last head by a person other than its author, with the plan and proposal at the merge commit carrying the proposed hash, and caches the answer under `.guren/plans/`, so approving takes no second commit. The `plan-write` and `plan-implement` skills use the two flags; an agent never approves a plan without one.
