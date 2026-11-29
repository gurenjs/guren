---
'@guren/cli': minor
---

`change:evidence` opens `evidence.json` and `evidence.md` with a reading list (RFC 0040 §12). For each fact above low, it shows what the fact points at and the question it leaves:

- the hunks of an edit, with the declaration each falls in at the head;
- an added file's size, exports and importers, and a deleted file's importers at the base;
- a policy's abilities added, removed and rewritten;
- a dependency file's packages with both ranges;
- the acceptance ids a high file carries.

Edits outside the plan come before those a declaration lowered, and the list ends with how many facts at low it left out. In GitHub Actions each location links to its lines at the head. `record.json` does not carry the list.
