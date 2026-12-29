---
"@guren/server": minor
---

Guren runs on Hono 5, and keeps running on Hono 4.13.26 or later. A new app gets Hono 5. An existing app keeps the Hono 4 in its lockfile until its next `bun update`, and `"hono": "^4.13.26"` in its `package.json` holds it there. Sessions and CSRF tokens stay valid across the move. The [Upgrading guide](https://guren.dev/docs/guides/upgrading) lists what Hono 5 changes for an app that uses Hono directly.

`app.listen()`, the broadcasting WebSocket, static assets and `createLambdaHandler()` now use the `@hono/bun` and `@hono/aws-lambda` packages, which Hono 5 split out of `hono`. On Lambda, a request header sent more than once is joined with `, ` instead of `; ` (cookies keep `; `), and a response in a charset other than UTF-8 is sent base64-encoded.

A route path Hono cannot compile, such as a constraint that is not a valid regular expression, now fails when the app boots, naming the route. Before, every request to the app failed.
