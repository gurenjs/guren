---
'@guren/cli': minor
---

`guren docs:graph` and the docs viewer draw each event-storming board under `docs/boards/` as a `board` node, joined by a new `names` relation to every model its notes link to. An edge to a model the app does not have is a warning.
