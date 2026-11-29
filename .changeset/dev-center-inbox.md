---
'@guren/cli': minor
'@guren/server': minor
---

The Dev Center opens on an inbox (RFC 0040 §12). It lists every decision the line waits on that the checkout can tell:

- plans to review, stalled steps and plans ready to close, judged as the plan page judges them, each decision as a command quoted for the shell with `--app`;
- plans that would not read;
- draft lessons under `docs/lessons/`;
- the stages `guren factory:status` reads as `missing`, with the command where the fix is one.

Plans an agent can continue are listed apart, and the tab title carries the count. Pull requests and issues are not read yet, and the inbox says so under the list rather than reading as empty. `@guren/server` mounts the two new routes, `/_guren/inbox.json` and `/_guren/inbox/line.json`; with an older server the inbox says to update.
