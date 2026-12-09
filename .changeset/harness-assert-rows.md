---
'@guren/cli': patch
'@guren/testing': patch
---

The agent harness's testing rule and reference now cover `assertRows()`: `has` and `missing` patterns read from the same rows as `assertOrdered()`, the rows a `missing` needs so it can fail, the three failure outcomes, and the `assertRows()` call `plan:verify` requires for each `expect.rows` entry of a plan behaviour. Run `bunx guren agent:sync` to take them. The `@guren/testing` README introduces the same API.
