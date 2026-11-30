---
'@guren/cli': minor
'@guren/server': minor
---

The Dev Center gains a line page, `/_guren/line` (RFC 0040 §12). It shows each stage of `guren factory:status`, read with `--remote`, with what it read and the command that moves it on. The numbers of §11 are not counted yet, and the page says so.

`guren inbox` prints one line with how many decisions wait on a person, counted as the Dev Center's inbox counts them, and the Dev Center's address. It starts the Dev Center when none runs, except in CI, under `NODE_ENV=production` or outside an application, and names what it could not read; `--remote` also counts pull requests and issues. The agent harness tells the agent to end each hand-off with that line: a new harness in `CLAUDE.md` or `AGENTS.md`, an existing one through the `plan-implement` skill `agent:sync` refreshes. `@guren/server` mounts the two new routes.
