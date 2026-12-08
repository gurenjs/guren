---
"@guren/cli": minor
---

The `guren-new-app` skill of the agent plugin gains a setup page. Where the agent can show a local page beside the chat (Claude Desktop's preview pane, an IDE's built-in browser), it starts `scripts/setup.ts` from the skill's directory, and you pick the app's name, starter, database, rendering mode, sign-in, agents and git on one page. The page runs nothing: it hands the agent the `bunx create-guren-app` command for those choices, which the agent then runs. Without a pane, the skill asks in text as before. The catalog now publishes every file of a skill, and its audit holds the page's choices and flags to `create-guren-app`'s own.
