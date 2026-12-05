---
"@guren/cli": minor
---

`guren release:check` runs before a deploy (RFC 0040 §5, §9) and reads, from the introspected app, the routes still on the prototype fixture: `none`, `dark` (every one left dark by `prototype: { inProduction: 'skip' }`), `refused` (a production boot refuses them) or `unread`, exiting 1 on the last two. The app is introspected whatever its routes files say, so a provider's prototype route counts; an app that cannot be introspected is held only when a routes file passes the handler. The Deploy workflow `guren add review` writes runs it before its Deploy step, so a refusal skips the deploy, and `release:record --check` carries the result into the release record, listing the routes left dark or the ones that held the release. `guren add prototype --remove` also removes the loader given with `inProduction: 'skip'`, and the prototype backlog of `guren context` says when a production boot answers those routes 404.
