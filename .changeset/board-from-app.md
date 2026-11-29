---
'@guren/cli': minor
---

`guren board:new --from-app` seeds an event-storming board from the code's event flow: an event note per event, a command note per action that causes something and per job, a reaction per listener, an external note per mail and notification, an arrow per pair and a section per module, each note linked to its element. `--module` and `--event` narrow it.
