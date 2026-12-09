---
"@guren/cli": minor
---

Stamp what a revision of a proposed plan adds or renames. `plan:revise` on a proposed parent writes a context stamp for each such element in the plan's new `stamps` field, beside the baseline it carries unchanged, and the revision record carries the map so a replay reaches its result. Freshness reads a stamp ahead of the baseline's entry, so once the element is built the approval settles it as the plan's own work instead of reporting a collision. The revision is refused, writing nothing, while such an element already reads as built or its name is taken. Stamps are kept while an element keeps its name, and a revision of an approved plan takes none. A plan with `stamps` needs `planVersion` 6.
