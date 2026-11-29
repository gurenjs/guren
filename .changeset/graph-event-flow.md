---
"@guren/cli": minor
---

`guren graph` now shows the event flow (RFC 0044 §2). The graph gains `event`, `listener`, `job`, `mail` and `notification` nodes and four relations, read from source:

- `emits`, `dispatches` and `sends` start at the controller, job or listener whose method makes the call, with the action or member and the form (`form:broadcast` for `broadcastEvent()`) as evidence;
- `listensTo` pairs a listener with its event, from its `static event` or from an `on()` handler that runs it.

A call whose subject the reader cannot follow to a class is listed as unresolved and leaves its relation partial.

The JSON moves to `schemaVersion: 2`, and the published schema with it. A consumer that switches on `kind` or `relation` sees new values, and one that validates against version 1 refuses the output, so check the field. `deps:exposure` judges only the sections it reads, so a partial event-flow section never fails it, and its attribution is unchanged. The Dev Center's symbol filter lists the new kinds.
