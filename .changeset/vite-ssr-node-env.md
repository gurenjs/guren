---
"@guren/server": patch
---

The Vite plugin defines `process.env.NODE_ENV` for the SSR build, so `.guren/ssr` carries only the production build of React instead of both: the blog's SSR bundle shrinks from 2.7 MB to 1.2 MB and loads faster on a cold start. An app's own `define` still wins.

On Vite 8 the client build puts React, React DOM and the scheduler in a `react-vendor` chunk of their own again, so upgrading a Guren package no longer invalidates the browser's cached copy of React. An app that sets `build.rollupOptions.output.codeSplitting` keeps its own grouping, as one that sets `manualChunks` already did.
