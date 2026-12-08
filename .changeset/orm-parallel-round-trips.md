---
'@guren/orm': patch
'@guren/server': patch
---

Sibling eager loads (`with(['author', 'comments', 'tags'])`), `withCount()` over several relations, `paginate()`'s COUNT and page query, and a route's model bindings (`/posts/:post/comments/:comment`) now run at the same time instead of one after another, outside transactions. The results, the order of relation keys on each record and the error thrown when a query fails (a route's first missing parameter is still the 404) are unchanged.
