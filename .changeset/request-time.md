---
"@guren/server": patch
---

Requests take less time in the framework: security headers are written with fewer lookups, a controller route without model bindings skips the binding steps, and `this.json()` and `validateBody()` do less work per call. Headers, validation and the public API are unchanged.
