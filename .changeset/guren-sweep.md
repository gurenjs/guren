---
"@guren/cli": minor
---

Add `guren sweep` (RFC 0040 §10). It reads the checks that report without writing (the dependency advisories of `guren audit`, `agent:sync --dry-run`, `check --docs`, `check --spec`, `change:policy --check` and `factory:status`) and groups what they find by class; a check it could not read is listed as such, never as clean. With `--file` it keeps one GitHub issue per class through `gh`, labelled `guren:sweep`: opened or rewritten while the class has findings, with a comment for what is new, and closed once it comes back clean. `guren add review` now also writes `.github/workflows/sweep.yml`, which runs it weekly; run `add review` again to add it to a repository set up before. `factory:status` reads the maintain stage from that workflow, and the Dev Center's inbox counts an issue whose only label is `guren:sweep` as intake.
