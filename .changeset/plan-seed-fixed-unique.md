---
"@guren/cli": patch
---

`plan:scaffold` names, in its tests report (`fixedUnique`) and at the top of the test file, each seeded row that writes fixed values into every column of a key, a unique column or a unique index. Nothing in the file resets the database, so the next case or run that seeds the same values fails at its insert until the test database is reset before each case.
