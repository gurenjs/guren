---
"@guren/cli": patch
---

`guren key:generate` and `guren lang:list --json` print their value with no `[log] ` prefix when `CI` is set, so `bunx guren key:generate | aws amplifygen3 var set APP_KEY --secret` stores a key the app accepts.
