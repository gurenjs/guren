---
"@guren/cli": minor
---

A plan behaviour's `expect.sideEffects` now closes the side effects it names (RFC 0044 §4). The `tests` step of `plan:scaffold` binds each expected event, job or notification to its fake before the request and asserts it after, and `plan:verify` fails a tests run whose case does not make that assertion. A verified step then completes those side effects, and `plan:close` names `expect.sideEffects` for an event, job or notification no behaviour expects. A behaviour can no longer expect a mail: `fakeMail()` does not record which class built a message.
