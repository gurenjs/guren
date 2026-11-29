---
"@guren/cli": minor
---

`spec:generate` writes a fifth view, `docs/spec/events.md` (RFC 0044 §3). It shows:

- per module, each event with what emits, broadcasts and listens to it;
- each job, mail and notification with what dispatches or sends it;
- one Mermaid flowchart of the whole app.

It is read from source alone, as the other views are, and carries no line numbers, so an edit above a call does not move it.

In an app that already commits `docs/spec/`, a missing `events.md` is an advisory warning (`spec-view-missing:events.md`, fixed by `spec:generate`) until it is generated, so upgrading turns no gate red. A committed `events.md` that is out of date fails like any other view.
