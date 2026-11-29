---
'@guren/plugin-ai': minor
'@guren/testing': minor
---

An in-process agent running in a conversation now asks the user about a `confirm` tool in that conversation (RFC 0043 §1). The route's rehearsal runs first. When it passes, the turn ends on an AI SDK tool approval request, which is stored in the conversation and shown by `useChat` as a tool part in the `approval-requested` state. This applies to a run bound to a user, whose class has no `output` schema, outside a queued run. The user answers on that conversation with `prompt()` or `stream()`, passing an `AgentAnswer` (`{ approval, approved, reason? }`) in place of a message, or an array of them when one step asked several questions. The approved call then runs for the arguments the model asked with. An answer is not claimed atomically: two deliveries of the same answer arriving together both run the call. The answer is checked against the stored conversation, so a client cannot forge one for a call nobody asked about. A chat whose page sends only messages shows the request without buttons until it sends an answer. `fakeAi()` records such a call with `input: ''` and the answers under `answer`.
