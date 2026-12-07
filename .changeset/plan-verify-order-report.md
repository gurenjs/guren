---
'@guren/cli': minor
---

`guren plan:verify` reads the `guren:order` line a failed `assertOrdered()` leaves in the junit report and records it on the behaviour (RFC 0046 §4): the step record's `acceptance[n].order` and `--json` carry the outcome, the key, the direction the plan's `expect.order` gives it, the row number and the two rows, and the text prints them under the behaviour (`order violated: publishedAt asc, at rows 1 and 2`, then each row with control characters escaped). An `unexercised` or `unreadable` order prints its reason. A line that does not hold the shape `assertOrdered()` writes is not read as one. Bun 1.3.x writes no failure message into the report, so its records carry no rows; the behaviour still fails by its id.
