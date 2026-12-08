---
'create-guren-app': patch
---

The CI workflow in a new app now cancels a pull request's previous run when a new commit is pushed to it. Pushes to `main` still each run to completion.
