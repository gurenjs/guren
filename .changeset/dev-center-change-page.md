---
'@guren/cli': minor
'@guren/server': minor
---

The Dev Center shows one change at `/_guren/changes/<id>` (RFC 0040 §12). The page opens with the reading list, then shows:

- the floor and holds;
- the facts;
- the gate;
- the plans with their steps and red runs;
- the browser cases;
- a link to the full diff.

`local` reads this checkout's last `change:evidence`, which the inbox lists when it is not eligible for low. A pull request's number reads, through `gh`, what its newest Change run uploaded for its base. That is `evidence.json` where the workflow uploads it, which the workflow `guren add review` writes now does for 30 days, and otherwise the codes and lanes of `record.json`. The inbox opens each pull request there. An app with the earlier workflow writes it again with `guren add review --force` to upload the evidence. `@guren/server` mounts the two new routes.
