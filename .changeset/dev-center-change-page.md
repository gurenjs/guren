---
'@guren/cli': minor
'@guren/server': minor
---

The Dev Center shows one change at `/_guren/changes/<id>` (RFC 0040 §12). The page opens with the reading list, then shows:

- the floor and holds;
- the facts;
- the gate;
- the plans with their steps and red runs;
- the browser case counts;
- a link to the full diff.

`local` reads this checkout's last `change:evidence`, which the inbox lists when it is current and not eligible for low. A pull request's number reads, through `gh`, what the newest Change run of that pull request uploaded for its head and base. That is `change.json` where the workflow uploads it, and otherwise the codes and lanes of `record.json`. `change:evidence` writes `change.json` (the facts and the reading list, with no command output and no hold message), and the workflow `guren add review` writes uploads it for 30 days; the Change Review guide has the step for an earlier workflow. An artifact is size-checked before it is downloaded, and only its one file is read. The inbox opens each pull request on the page and keeps a GitHub link beside it. `@guren/server` mounts the two new routes.
