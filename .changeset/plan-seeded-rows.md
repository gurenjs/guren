---
"@guren/cli": minor
---

Plans gain `seed` on a behaviour at plan version 7 (RFC 0048): the rows its test inserts before the request, in order, each naming a model of the plan, its attributes and the earlier rows it points at. The plan's checks refuse a duplicated row name, a reference to a later row, an attribute the model does not declare (suggesting the attribute for an SQL column name) and a row of a module's model, and warn about a required column the row leaves out. An order whose seeded rows are already in the expected order, or whose later keys no tie exercises, is warned about, and so is an order by id ascending, which SQLite returns with no sort. A `missing` row of `expect.rows` that the behaviour seeds needs no `expect.database` row. Until the scaffold writes the inserts, each seeded row is a `given()` call that throws.
