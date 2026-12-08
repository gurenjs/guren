---
"create-guren-app": patch
"@guren/cli": patch
---

The lint config a new app ships (and `guren add lint` writes) ignores `public/assets/**`, where the Vite build writes its minified bundles, in place of `public/build/**`, which nothing writes. `guren gate` and the lint edit hook skip the same directory. An existing app can make the same edit in its `.oxlintrc.json`.
