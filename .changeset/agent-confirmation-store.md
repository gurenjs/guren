---
'@guren/server': minor
'@guren/core': minor
---

The invocation pipeline can now ask a `confirm` tool's user later instead of refusing the call (RFC 0043 §2). Pass `confirmations: createAgentConfirmationContext({ store, notify }, principal, { approvals })` to `createAgentInvocationPipeline()`. An unconfirmed call the route would accept then files a record for the principal, and the next identical call runs once they confirm. Confirmation records are fingerprinted apart from approvals (`agentConfirmationFingerprints()`, key purpose `agent-confirmation`), so one never passes for the other. `createAgentConfirmationContext()` refuses the approval queue's own store. A confirmation record carries `kind: 'confirmation'`, which a store must persist, and an answer route checks `agentConfirmationAnswerableBy(record, user)` before recording the user's answer: it accepts only a confirmation record of that user. For a tool that also declares `approval: 'required'`, the user's answer is spent only once the approval gate lets the call through. Without `confirmations`, a `confirm` tool is refused as before.
