---
'@guren/plugin-ai': minor
'@guren/testing': minor
---

An in-process agent running in a conversation now asks the user about a `confirm` tool in that conversation (RFC 0043 §1). The route's rehearsal runs first. When it passes, the turn ends on an AI SDK tool approval request, which is stored in the conversation and shown by `useChat` as a tool part in the `approval-requested` state. The user answers with `prompt()` or `stream()` given an `AgentAnswer` (`{ approval, approved, reason? }`) in place of a message, on that conversation. The approved call then runs once, for the arguments the model asked with. The answer is checked against the stored conversation, so a client cannot forge one for a call nobody asked about. A chat whose page sends only messages shows the request without buttons until it sends an answer. `fakeAi()` records such a call with `input: ''` and the answer under `answer`.
