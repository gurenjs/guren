---
'@guren/plugin-ai': minor
'@guren/cli': minor
---

A chat can now answer the confirmations an agent asks in it (RFC 0043 §1.2). `ChatRequestSchema` accepts a user turn (`ChatTurnSchema`) or `{ conversation, answers }` (`ChatAnswerSchema`). `createChatTransport()` posts the answers that `addToolApprovalResponse()` recorded on the last assistant message, and `@guren/plugin-ai/client` re-exports `lastAssistantMessageIsCompleteWithApprovalResponses` for `useChat({ sendAutomaticallyWhen })`. `make:ai-agent --chat` writes a controller and routes on `ChatRequestSchema`, and an `AgentChat` that shows each question with **Run it** and **Cancel**. An `AgentChat.tsx` copied by an earlier release is the app's own and is not rewritten. Copy the new one with `--force`, or add the buttons by hand.
