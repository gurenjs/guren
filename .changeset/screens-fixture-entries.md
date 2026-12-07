---
'@guren/cli': minor
---

`plan:scaffold --step task/screens/pages` now writes a page data type for each added resource a created page's prop names (`resources/js/types/<Model>.ts`), and the prototype fixture's seed and one entry per route it registers. A value it cannot write calls `unwritten()`, which throws when the screen opens. Under screens first, the entity's scaffold step writes the resource with that data type as its payload parameter, so a `toArray()` that drifts from the screens fails the typecheck.
