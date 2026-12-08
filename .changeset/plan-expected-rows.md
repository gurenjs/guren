---
'@guren/cli': minor
---

Plans can state the rows a list holds or leaves out (RFC 0047 §2). A behaviour's `expect.rows` lists entries of the shape `assertRows()` takes: a `rows` source (a prop of the expected page, a path into the JSON body, or a command's printed lines), with `has` and `missing` rows of named JSON values. Such a plan declares `planVersion` 6. The checks refuse a source the behaviour's target does not answer with, rows beside a redirect, an entry with neither side, a name twice or with a `__proto__` segment, a printed-line name outside the fields or with a value that is not a string, a `missing` a `has` of the same source matches, a name the prop's resource does not declare, and a `missing` with no database row stated beside it; they warn about rows with no `given`. `plan:verify` does not read `assertRows()` yet, so it fails the step of a behaviour that expects rows before any test runs, and the producer prompt leaves `expect.rows` out.
