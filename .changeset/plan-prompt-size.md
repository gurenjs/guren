---
'@guren/cli': patch
---

`guren plan --print-prompt` prints the plan's JSON Schema about half its former size: each subschema used more than once (an element's `change`, among others) is written once under `definitions` and referenced, and the schema is broken over lines only where a value does not fit 160 characters. The whole output goes from about 100 KB to about 47 KB. `--json` carries the same referenced schema.
