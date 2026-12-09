---
"@guren/cli": minor
---

`plan:scaffold` writes a behaviour's seeded rows as `forceCreate()` calls on the root's models in a tests step, and signs in as the row the behaviour's actor names. An attribute the insert needs and the seed leaves out is an `unwritten()` value, which now returns `never`.
