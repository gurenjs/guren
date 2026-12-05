---
'@guren/testing': minor
---

Add `TestApp.console()` and `assertOrdered()` (RFC 0046 §1, §2). `app.console(kernel, 'posts:scheduled', ...args)` runs a registered console command in process and returns a `ConsoleResult` with the exit code and what the command wrote to its output, `stdout` and `stderr` apart, one entry per line; the kernel's own output is put back afterwards, calls on one kernel run one at a time, and an unregistered name, `help` and `list` are rejected. `assertOrdered({ rows, by })` on a `ConsoleResult` (rows split from the printed lines) and on a response (an Inertia prop or a path into the JSON body) fails with the two rows that break the order, and also when the rows could not have shown a violation (fewer than two rows, or a key that decides no adjacent pair) or could not be read (a missing key, a `null`, mixed types, a wrong field count). The thrown message ends with a `guren:order` line carrying the same facts as JSON.
