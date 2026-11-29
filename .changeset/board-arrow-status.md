---
"@guren/cli": minor
---

`board:status` reads each arrow on a board against the application's event flow (RFC 0044 §3). An arrow is judged when both its notes link something the app has:

- an action or route emitting, broadcasting, dispatching or sending what the next note links;
- a job or listener doing the same;
- an event handled by a listener;
- an event reaching a job, mail or notification through one of its listeners, named as `through <Listener>`.

Each arrow is `present`, `missing`, `unknown` (its source holds a call the reader could not follow to a class) or `unjudged`. The text output lists the judged arrows and `--json` carries them as `arrows`, an addition within report version 1.

The Dev Center canvas draws a missing arrow dotted in the warning colour and an unknown one dotted in grey, says why on hover, and counts the missing arrows under the board. An older CLI's report, which has no `arrows`, draws as before.
