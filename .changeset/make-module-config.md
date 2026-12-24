---
"@guren/cli": patch
---

`make:module` writes `config: []` into the module's `defineModule()` descriptor, with a comment naming `./config/<key>.ts` as where the module's own config definitions go.
