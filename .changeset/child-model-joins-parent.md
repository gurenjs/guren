---
"@guren/cli": minor
---

The derived tasks of a plan now create a child model's table before the parent's actions need it. An added model that belongs to another added one and has no controller, page, command or behaviour of its own joins the parent's task, so the parent's `scaffold` and `data` steps create both tables; it used to be a task of its own that came after the parent's tests (RFC 0030 §5). `plan:scaffold` names the validator and routes files of such a step after the parent. A child with work of its own keeps its task, and the new advisory check `plan:expected-model-unwaited` names a behaviour that checks rows of a model a later task adds or alters.

Updating in the middle of a plan of this shape changes its remaining steps: the child's task is gone and its elements belong to the parent's steps. A parent `scaffold` step that already ran is not written again, so write the child's model by hand in the parent's `data` step and run `plan:verify --step` on that step.
