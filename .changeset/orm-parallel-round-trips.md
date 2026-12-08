---
'@guren/orm': patch
---

Sibling eager loads (`with(['author', 'comments', 'tags'])`), `withCount()` over several relations and `paginate()`'s COUNT and page query now run at the same time instead of one after another, outside transactions. The results, the order of relation keys on each record and the error thrown when a query fails are unchanged.
