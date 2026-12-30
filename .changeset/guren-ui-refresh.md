---
"@guren/cli": minor
"create-guren-app": minor
"@guren/server": patch
---

Guren UI has a new look. `guren.css` moves to warm grounds in both schemes, edges controls more strongly, uses 6px and 10px radii and drops the resting shadow on cards; every earlier token keeps its name, and `--g-field`, `--g-focus`, `--g-danger-line` and `--g-shadow-btn` are new. `Alert` prints an icon on a tinted ground and takes `title` and `action`, so its `title` prop no longer sets the HTML tooltip. The ghost button and the current page number are neutral, and a disabled button is gray rather than faded. `guren add ui` copies a new `LinkCard`, a card whose title is its one link and covers it, and `make:feature`'s index page lists records with it. `guren upgrade` applies the look to an unedited `guren.css` and unedited copies only. The error pages, the plan page, the docs viewer and the Dev Center follow the same values.
