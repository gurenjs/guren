This project ships with an agent harness wired into `.claude/settings.json`:
a `SessionStart` hook injects the `guren context` project map and prints the
address of the Dev Center (`guren dev-center --ensure` starts one when none
runs), where the person follows plans and boards, and a
`PostToolUse` hook (`.claude/hooks/check-after-edit.ts`) re-runs `guren check`
after edits to routes, controllers, models, schema, or pages, and runs oxlint on
the edited file when the app has an `.oxlintrc.json` (`bunx guren add lint`
writes one; warnings are reported too). Its findings arrive as context next to
the edit's result and never block the edit: midway through a change that spans
several files, a routes file not wired yet or an import whose use comes in the
next edit is expected. Fix a finding the edit itself introduced right away, and
make sure the rest are gone once the change is complete. Files git ignores are
not checked. A `Stop` hook (`.claude/hooks/gate-on-stop.ts`) runs `guren gate` when you finish a
turn with uncommitted changes: codegen, typecheck, lint, `check`, `audit`, and
the test suite, the same stages CI runs. If any stage fails, or `audit` warns
on a file you changed (a mutating action with no authorization, request data in
a force write), the stop is blocked once and the findings come back to you — fix
them in the same turn rather than leaving them for CI. Run `bunx guren gate`
yourself before declaring a change done. The same hook verifies the plan step
`bunx guren plan:next` marked (`plan-implement` skill): while the step is not
verified it sends you back, up to three times, then records the step as stalled
and says why. The injected map
ends with a "Guren API Signatures"
digest of the ORM, controller, and testing APIs — those signatures are already
in your context before you write any code. Framework-managed files
(`.claude/rules`, `skills`, `agents`, `hooks`) can be refreshed anytime with
`bunx guren agent:sync`.

When you hand the work back to the person, end with the line `bunx guren inbox`
prints: how many decisions wait on them and the address of the Dev Center that
lists them.

Detailed, verified API rules live in `.claude/rules/*.md` and load automatically
based on the files you are editing (glob-scoped).
