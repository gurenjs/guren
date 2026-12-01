---
"@guren/cli": minor
"@guren/server": minor
---

The Dev Center your dev server mounts can now take decisions. Run the dev server with `GUREN_DECISIONS=1` beside `GUREN_MCP=1`, and it opens the same loopback decisions listener `guren dev-center` does, the first time a page asks for its address; a `bun --hot` reload replaces it with a new token. `guren browser:serve` starts the app with `GUREN_DECISIONS=0`, so the instance an agent's browser drives never has a listener, and `guren add review` offers the flag for the `dev` script without writing it. `@guren/server` mounts `/_guren/decisions.json` behind the Dev Center's guard.
