---
"@guren/server": minor
"@guren/cli": minor
---

`createApp({ prototype: { load, inProduction: 'skip' } })` lets a production boot start while some routes are still on the prototype fixture (RFC 0040 §5). The fixture is never loaded; each `prototype` route answers 404 in place, before its route middleware and contract, so a route registered after it does not take its requests. The boot logs those routes, `app.darkPrototypeRoutes()` lists them, a navigation entry linking to one is hidden, and the introspection manifest carries `prototypeInProduction` on each prototype route. `guren doctor`'s `prototype-routes` warns instead of failing when the manifest shows `skip`. The loader passed alone keeps refusing a production boot, and `GUREN_PROTOTYPE_ROUTES=1` still serves the fixture.
