---
'@guren/plugin-ai': minor
---

An in-process agent bound to a user can now call a `confirm` tool (RFC 0043 §2). Configure `aiPlugin({ confirmations: { store, notify } })`. The call then files a record for the user the run acts for, and the next identical call runs once that user confirms. A run bound to a service principal is still refused, because nobody can answer for it. Without `confirmations`, a `confirm` tool is refused as before, and the message names the option to set. The plugin refuses to boot when the confirmation store is the approval store.
