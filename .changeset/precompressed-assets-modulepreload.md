---
"@guren/server": minor
"@guren/core": patch
"@guren/plugin-vercel": patch
---

The Vite plugin writes `.br` and `.gz` copies of the larger client build files, and an app served by Bun sends them to browsers that accept the encoding (`guren({ precompress: false })` turns this off; the deploy plugins leave the copies out of their uploads). Production pages also list `<link rel="modulepreload">` for the client entry's chunks and the current page's chunk, and the manifest the deploy builds bake in keeps the chunk imports those links need.
