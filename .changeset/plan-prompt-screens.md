---
"@guren/cli": patch
---

`guren plan --print-prompt` now tells the producer to write `"screens": "first"` when the plan adds a page and the application has the prototype fixture module, in place of telling it to leave `screens` out. The screens task is worked under a proposal and a walk's revision is stamped (RFC 0040 §5), so a plan with screens first can now go through the loop.
