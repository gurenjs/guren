---
'@guren/cli': minor
---

Plans can state the rows a list holds or leaves out (RFC 0047 §2). A behaviour's `expect.rows` lists entries of the shape `assertRows()` takes: a `rows` source (a prop of the expected page, a path into the JSON body, or a command's printed lines), with `has` and `missing` rows of named JSON values. Such a plan declares `planVersion` 6. The checks refuse a source the behaviour's target does not answer with, rows beside a redirect or a status with no body rows (204, 205, 3xx), an entry with neither side, a name twice or with an empty or `__proto__` segment, a number too large to read, a printed-line name outside the fields or with a value that is not a string or holds the line's separator, a `missing` a `has` of the same source matches, a name the prop's resource does not declare, and a `missing` with no database row stated beside it; they warn about rows with no `given`.
