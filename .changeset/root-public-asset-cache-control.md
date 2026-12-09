---
"@guren/server": patch
---

Files served from the root of `public/` (`/favicon.svg`, `/robots.txt`, fonts) are now sent with `Cache-Control: public, max-age=3600` instead of a year-long `immutable` cache, so a deploy that replaces one reaches browsers within an hour. `rootPublicAssets: { cacheControlHeader }` still sets any other value; hashed build output under `/public/assets/` keeps its one-year `immutable` header.
