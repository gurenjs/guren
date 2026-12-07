---
'@guren/cli': minor
---

`plan:scaffold` writes a command behaviour's test and an order's assertion from the plan (RFC 0046 §4). A behaviour that names a `command` gets the `console()` call on the `TestApp` with the command's name, the kernel `src/console.ts` exports imported once the application has booted, and its `expect.exitCode` and `expect.order` asserted on the result, along with its database rows and side effects. A route behaviour's `expect.order` is chained on the planned request. Both read back through `plan:verify`'s check with no finding. A command another task generates, a module's command, or an application whose `src/console.ts` exports no `kernel` is left as an `unwritten()` call naming why.
