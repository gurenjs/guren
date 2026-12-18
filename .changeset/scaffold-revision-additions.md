---
"@guren/cli": minor
---

`plan:scaffold` now writes what a revision adds to a `tests` step or a screens `pages` step it wrote before, instead of refusing because the step's files exist (RFC 0030 §5). The `tests` step writes each behaviour no test file carries yet, into the task's file or the first free `<name>-2.test.ts` beside it. The `pages` step adds the missing routes, validators, data type fields and fixture entries to the files it wrote, placing a route before the first route the plan lists after it. It lists what it could not place, and the rows that need a value for an added field. A data type file `make:feature --prototype` wrote now gets the planned fields it lacks too. `plan:next` names `plan:scaffold` for such a step with what is missing, and a run with nothing left to write is still refused.
