---
"@guren/cli": minor
---

Work a screens-first plan's screens task from its proposal. `plan:next`, `plan:scaffold` and `plan:verify` refuse a plan with `screens: 'first'` until it is proposed (`plan:approve --propose`), and under the proposal they take the screens task alone: `plan:next` lists every other step as waiting for the approval (Foundation included, which the screens task waits for), a whole-plan `plan:verify` runs only that task, and the Stop hook verifies a marked screens step. A screens step does not verify while an added element of another task already exists, or while a route it creates is served by anything but the `prototype` handler; its record lists each under `beyondScreens`.
