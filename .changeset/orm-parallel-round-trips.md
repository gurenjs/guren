---
'@guren/orm': patch
'@guren/server': patch
---

Sibling eager loads (`with(['author', 'comments', 'tags'])`), `withCount()` over several relations, `paginate()`'s COUNT and page query, and a route's model bindings (`/posts/:post/comments/:comment`) now run at the same time instead of one after another, outside transactions. The results, the order of relation keys on each record and the error thrown when a query fails (a route's first missing parameter is still the 404) are unchanged.

Reads overlap only where every adapter they go through allows it: sibling relations stay one at a time when any related, through or morph-target model (nested paths included) uses an adapter that does not opt in. `paginate()` reads the requested page beside the COUNT only when it skips at most 10,000 rows, so an out-of-range page within that bound takes three queries where it took two, and a deeper or out-of-range page beyond it reads after the COUNT as before.
