---
"@guren/cli": patch
---

The tests scaffold now writes a seeded row's value for a field the model's base class adds to what it is created with: `password` on an `AuthenticatableModel` is written as a string, where it was left as an `unwritten()` call because no column declares its type. `plan:order-given` no longer says a command behaviour with a seed "gives no rows": where the task names no model, it judges the one seeded model whose rows state the order's keys, and says nothing when no single model does (RFC 0048).
