---
'@guren/server': minor
---

`Resource.collection()` and `collect()` now return the resource's `TData[]` (what its `toJSON()` returns) instead of `ResourceData[]`, so a typed collection is assignable to a page prop of that type without mapping each row by hand. A resource that declares no `TData` still yields `ResourceData[]`.
