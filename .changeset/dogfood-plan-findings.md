---
'@guren/cli': patch
---

A plan's redirect may name a `GET` route as well as a path: the screens fixture redirects by that name instead of taking it for a path, and `plan:redirect-target` fails a `to` that is not a path, an absolute URL or a `GET` route the plan keeps. `plan:column-default` fails a bare `now` default on a date or datetime column, which the scaffold wrote as SQL naming a column. `change:lane` reads the root `README.md`, `CHANGELOG.md` and `LICENSE` as documentation (`ambient`, low) rather than `source-edited`.
