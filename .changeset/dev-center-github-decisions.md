---
'@guren/cli': minor
---

The decisions listener of `GUREN_DECISIONS=1 guren dev-center` also reviews a pull request and triages an issue, through the person's own `gh` (RFC 0040 §12). A pull request's change page links a confirmation that shows its head commit and posts an approval or a request for changes bound to that commit, refused once the pull request gained a commit or closed. An untriaged issue in the inbox links one that adds labels, assigns the person, or closes it as completed or not planned. Each value the person writes reaches `gh` as one argument. A decision must name a confirmation the listener served for that exact target, and every decision that reaches the target's re-read is logged beside the plan decisions.
