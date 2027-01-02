---
paths:
  - "packages/server/src/mvc/inertia/initial-page.ts"
  - "packages/server/src/mvc/inertia/**"
---

# Inertia initial page

## Files

- `packages/server/src/mvc/inertia/initial-page.ts`: The Inertia initial-page element, written and read in one place: `initialPageElement()` and `INITIAL_PAGE_SELECTOR`, which `InertiaEngine.ts` writes the element and the page-global shim with (and `@guren/testing`'s controller mock its element), and `readInitialPage()`, the first `<script data-page="app" type="application/json">` scanned by opening tag so the shim that names the selector is never mistaken for the element, else a legacy `data-page` attribute. A payload that is not JSON throws, an absent one is `undefined`. Published as `@guren/server/internal/inertia-page`, importing nothing so a Node process loads it alone; `readInertiaResponse()` and `guren browser:doctor` read through it, and the browser-tests support template reads `window.__INERTIA_PAGE__`, which the shim sets from the same element. `tests/mvc/initial-page.test.ts` reads back what the engine writes
