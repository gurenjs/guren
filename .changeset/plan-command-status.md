---
'@guren/cli': minor
---

Read a plan's console command against the application (RFC 0046 §3). `plan:status` judges a command a behaviour runs: `planned` until `app/Console/Commands/<Class>.ts` declares the class, `present` once its `static signature` registers the planned name, `wired` once `src/console.ts` imports the class from that file and uses it, `drifted` on another name, and `blocked` where the signature is no string literal or the file does not parse. Both files are fingerprinted, so an edit to either expires the record. `plan:render` and `plan:approve` refuse a console name a command class of the application already registers (root and modules, read from source), settled as built once the plan's own `make:command` has run and a warning for a command a revision comes to run after it was generated, and an application with no `src/console.ts`. A command no behaviour runs is read as before.
