---
"@guren/cli": minor
---

`plan:scaffold` on a tests step now writes a request's path parameter from a seeded row (`/posts/${post.id}`) where the route's `bind` names the row's model for that parameter alone and the behaviour seeds exactly one row of it, other than the one it signs in as. It stays a `given()` call in every other case, a route with no `bind` and MySQL included. An actor that is neither `guest` nor a seeded row is now a `given()` call on every route: on one that needs no user, where the test silently requested as a guest, the call asks for a signed-in `user`, and takes `undefined` for a role by another name that is signed out. `plan:may-pass-now` and the scaffold's report still list such a behaviour, and now also list one whose seed fills its whole request on a route that answers already (RFC 0048).
