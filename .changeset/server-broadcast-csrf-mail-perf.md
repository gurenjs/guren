---
"@guren/server": patch
---

A broadcast serializes each event once for all of its SSE and WebSocket subscribers instead of once per connection, the CSRF middleware derives its signing key once per `APP_KEY` instead of on every request, and `nodemailer` is loaded at the first `SmtpTransport` send or `verify()` rather than when the app starts. Clients receive the same bytes and tokens stay valid across the upgrade; an app that is missing `nodemailer` now sees the import error in the send result instead of failing to start.
