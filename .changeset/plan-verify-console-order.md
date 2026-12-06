---
'@guren/cli': minor
---

Hold a behaviour's test to its console command and its order before `plan:verify` runs it (RFC 0046 §4). A behaviour that names a `command` needs a test carrying its id that calls `console()` on a `TestApp` with the command's name as a string literal, and one that expects an order needs `assertOrdered()` with `expect.order` written as a literal, on the result of that request or command (chained on the call, or on a `const` bound to it). A test that runs another command, asserts another order or asserts it on another response fails the step without a run, and a call the reader cannot follow is reported with its own reason; `tests:fail` and the red runs `change:evidence` observes read the same. Such a behaviour no longer fails as unreadable, so the plan prompt states the rules for `command` and `expect.order` and no longer asks a producer to leave them out, and `plan:next` names the console name a test passes.
