---
"@guren/cli": minor
---

A command behaviour that seeds rows now waits for the tasks that add or alter the models it seeds, and `plan:render` no longer warns that such a command's reads are unstated. Two new advisory checks: `plan:seed-model-unwaited` names a behaviour whose test runs in a task that comes before the edit of a model it seeds, and `plan:seed-actor` names an actor row of a model the app does not sign in with, read from the introspected app's user providers (RFC 0048 M3).
