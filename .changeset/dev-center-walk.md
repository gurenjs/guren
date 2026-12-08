---
"@guren/cli": minor
"@guren/server": minor
---

The Dev Center walks a screens-first plan's prototype: `/_guren/walk/<slug>` builds it from the checkout with the app's own Vite, frames it on the Dev Center's origin, and saves a comment against the plan view whose page is open in the saved review. The plan page and the plan's inbox card link to it, the dev server mounts the walk's routes, and the Vite plugin's dev watcher leaves `.guren/dev-center/` out.
