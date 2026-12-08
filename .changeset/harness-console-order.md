---
'@guren/cli': patch
'@guren/testing': patch
---

The agent harness's testing rule and reference now cover `http.console()`, `assertExitCode()` and `assertOrdered()`: running a console command in a test, the three places an order is read from, and why the rows need a tie and an insertion order other than the expected one. Run `bunx guren agent:sync` to take them. The `@guren/testing` README introduces the same two APIs.
