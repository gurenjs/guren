---
'@guren/orm': minor
---

`createPostgresDatabase()` now opens its client as a pool of up to 10 connections instead of one, so concurrent requests no longer queue behind a single connection and an open transaction no longer stalls every other request. Pass `clientOptions: { max: 1 }` to keep the old behaviour, as a serverless function with a per-instance connection budget should.
