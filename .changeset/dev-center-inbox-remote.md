---
'@guren/cli': minor
'@guren/server': minor
---

The Dev Center's inbox reads open pull requests and issues through your own `gh` login (RFC 0040 §12). Each open pull request is sorted by the change record the Change workflow uploaded for its head:

- a floor of medium or high, or a hold, is a held change waiting on you;
- a failed run or a draft pull request is listed under "With the agent";
- a low change with no hold is listed under "Flowing";
- a pull request with no record yet is listed under "Not judged yet".

A pull request that changes a plan without its approvals, and a draft lesson at a pull request's head, are listed too, and so is an open issue with no assignee and no label. With no `gh`, no login or no GitHub remote, the inbox says so above the list. `@guren/server` mounts the new `/_guren/inbox/remote.json` route.
