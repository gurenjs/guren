---
"@guren/cli": patch
---

`guren check` no longer parses the built client bundles in `public/assets/` as project source, so it runs faster and uses less memory once the app has been built. `check --changed` lists the changed files once instead of twice, and `--help` and every usage message end their lines without the trailing spaces that padded root `--help` to hundreds of kilobytes.
