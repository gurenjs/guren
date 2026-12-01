---
'@guren/cli': minor
---

`change:evidence` reads a plan approved by merging its pull request as approved in CI. For each proposed plan at the head it asks GitHub through `gh` what `plan:approve --from-merge` asks, before the gate, writing nothing, so the gate's check reads the plan as open, its steps run and its `plan-unapproved` hold goes; a plan GitHub does not show approved keeps the hold, with the reason. `--no-merge-approvals` skips the question, and `change:lane` asks it under `--merge-approvals`. The Change workflow `guren add review` writes now grants `pull-requests: read`; a workflow written before needs that permission on a private repository.
