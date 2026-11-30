---
'@guren/cli': minor
---

`change:evidence` opens `evidence.json` and `evidence.md` with a reading list (RFC 0040 §12). For each fact above low, it shows what the fact points at and the question it leaves:

- where each hunk of an edit is, with the declaration it falls in at the head;
- an added file's size, exports and importers, and a deleted file's importers at the base;
- a policy's abilities added, removed and rewritten;
- a dependency file's packages with both ranges or locked versions;
- the acceptance ids a high file carries.

Edits outside the plan come before those a declaration lowered, and the list ends with how many facts at low it left out. It holds locations, never a changed line, and writes every text from the change to `evidence.md` as text. In GitHub Actions each location links to its lines. `record.json` does not carry the list.
