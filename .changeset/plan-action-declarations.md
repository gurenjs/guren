---
'@guren/cli': minor
---

Plan version 8: an action may say `"noBody": true` (it reads no request body) and `"anyUser": true` in its `authorization` (every signed-in user may run it). The plan checks then ask a body-carrying route for no body validator, a mutating route that signs in for no policy, and the route for no `forbidden` behaviour. `noBody` beside a body validator fails, and `anyUser` on a route that requires no sign-in is a warning. The prompt and the plan page carry both.
