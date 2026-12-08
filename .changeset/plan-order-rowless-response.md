---
'@guren/cli': patch
---

`plan:render` and `plan:approve` refuse an `expect.order` on a route behaviour that also expects a redirect, a status whose response has no rows (204, 205, 3xx) or validation errors, under `plan:order-rows`: a test against such a response can only fail. `expect.rows` refuses validation errors beside it too, under `plan:rows-source`, by the same rule.
