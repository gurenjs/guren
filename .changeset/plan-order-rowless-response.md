---
'@guren/cli': patch
---

`plan:render` and `plan:approve` judge an `expect.order` on a route by the response it sits beside, as `expect.rows` is judged. A status whose response has no body (204, 205, 304) fails under `plan:order-rows`. A redirect, another 3xx status or validation errors give a warning, since such a response seldom carries rows but a JSON redirect or a custom validation renderer can return some. `expect.rows` follows the same rule under `plan:rows-source`: a redirect and a 3xx status other than 304 now warn instead of failing, and validation errors warn too.
