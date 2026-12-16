---
"@guren/cli": minor
---

The derived tasks of a plan now create a child model's table before the parent's actions need it. An added model that belongs to another added one and has no controller, page, command or behaviour of its own joins the parent's task, so the parent's `scaffold` and `data` steps create both tables; it used to be a task of its own that came after the parent's tests (RFC 0030 §5). `plan:scaffold` names the validator and routes files of such a step after the parent. A child with work of its own keeps its task, and the new advisory check `plan:expected-model-unwaited` names a behaviour that checks rows of a model a later task adds or alters.

Updating in the middle of a plan of this shape changes its remaining steps: the child's task is gone and its elements belong to the parent's steps. Where the parent's `data` step is verified already, its record still stands and `plan:next` goes on to the `http` step without the child's table. Run `plan:verify <plan> --step task/entity/<parent>/data` once after updating: it reads `incomplete`, and `plan:next` then returns the `data` step with the child's model to write by hand. Where the child's task was verified too, the same run lifts the child's elements, which read `drifted` until then.
