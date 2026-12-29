---
'@guren/orm': patch
'@guren/server': patch
---

A relation's model reference (`() => import('./User.js').then((m) => m.User)`) and the SSR entry are resolved once and remembered, instead of going through the module loader on every eager load and every server-rendered page. A reference that returned a different model from one call to the next now keeps the first one.
