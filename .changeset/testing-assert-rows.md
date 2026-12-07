---
'@guren/testing': minor
---

Add `assertRows()` (RFC 0047 §1) on a response and on a `ConsoleResult`. `assertRows({ rows, has, missing })` reads rows from the same places as `assertOrdered()` (an Inertia prop, a path into the JSON body, or the printed lines) and fails unless a row matches `has` and none matches `missing`, where a pattern maps dot paths to JSON values compared without conversion. A prop or path holding an object is read as one row. It also fails when the rows could not have shown a violation (a `missing` on no rows, a paginated list with a further page) or could not be read (a row without a path of the pattern, a deferred prop, a body that is not JSON). The thrown message ends with a `guren:rows` line carrying the same facts as JSON.
