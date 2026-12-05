---
"@guren/cli": minor
---

Add `guren release:record`, which writes the record a deploy keeps (RFC 0040 §9): the commit, the pull requests and change records since the previous release, the environment, the migrations added since then with their destructive-migration judgement, the deploy outcome and the post-deploy landmark check. `guren add review` now also writes `.github/workflows/deploy.yml`, which runs it after a deploy step you replace with your own, and `factory:status` reads the release stage from it.
