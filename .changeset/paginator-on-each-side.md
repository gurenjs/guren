---
'@guren/server': minor
---

`paginate()` and `Paginator` take `onEachSide`, which limits `links().pages` to the first page, the last page and that many pages either side of the current one. Without it every page is listed, as before.
