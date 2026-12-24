---
'@guren/plugin-markdown': patch
---

Raise the `sanitize-html` floor to `^2.18.2`, the release that fixes GHSA-8g6g-w2rq-xcmc (moderate). An installed app picks the fixed version up on its next `bun update`.

The plugin's default allowlist has no SVG tags, so rendering with the defaults was not affected. An app that adds SVG animation tags (`animate` or `set`) through the plugin's sanitize options should update: a crafted `attributeName` could still point a link at a `javascript:` URL.
