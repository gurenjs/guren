---
'@guren/cli': minor
---

`plan:verify` reads `assertRows()` (RFC 0047 §3). Each `expect.rows` entry of a behaviour needs an `assertRows()` on the result of the planned request or `console()` call whose literal equals it, chained on the call or on a `const` bound to it, or the step fails before any test runs (`unlisted`, or `unreadRows` for a call outside the literal grammar, which now takes booleans, `null` and negative numbers). A failed `assertRows()`'s `guren:rows` line is read from the junit report into the step record, `--json` and the text, as an order failure is. `plan:scaffold` writes one `assertRows()` per entry, after `assertInertia()` or `assertExitCode()` and before `assertOrdered()`, `plan:next` describes the rows a step's behaviours expect, and the producer prompt now asks for `expect.rows` where a request says which rows a list shows or hides.
