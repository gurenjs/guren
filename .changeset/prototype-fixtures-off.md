---
"@guren/server": minor
"@guren/testing": minor
---

`TestApp.fromApp(app, { prototypeFixtures: false })` turns the prototype fixture off for one TestApp (RFC 0040 §5). Each of its requests is marked, and a route still on the `prototype` handler runs its middleware and its params, query and body contract and then answers 501, so a test cannot pass on fixture data. The app loads the fixture on its first unmarked request rather than at boot (`Application.deferPrototypeFixture()`), and other TestApps of the same app keep the fixture in either order. The mark is honoured only under `GUREN_TESTING`, and `fromApp()` refuses the option on an app that cannot turn its fixture off. `fromApp(app, baseUrl)` still takes a base URL; the object form names it `baseUrl`.
