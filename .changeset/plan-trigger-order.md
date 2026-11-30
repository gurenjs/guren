---
'@guren/cli': minor
---

A plan's `triggeredBy` now orders the work: a listener waits for its event, and what emits, dispatches or sends a class waits for that class, with a listener that would land in Foundation placed in its event's task. `plan:scaffold` writes a listener that imports the event its `triggeredBy` names and lists its registration, and names an action's planned triggers in its comment.
