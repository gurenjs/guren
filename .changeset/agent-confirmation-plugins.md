---
'@guren/plugin-ai': minor
'@guren/plugin-agents': minor
---

In-process and durable agents can now call a `confirm` tool (RFC 0043 §2). Configure `aiPlugin({ confirmations: { store, notify } })`, or `confirmations` in `config/agents.ts`. The call then files a record for the user the agent acts for, and the next identical call runs once that user confirms. A durable agent parks the call and retries it itself. Pending results and `onToolApprovalSettled` events carry `kind: 'approval' | 'confirmation'`, `this.tools.status(requestId, kind)` reads the matching store, and the ledger records each row's kind. Rows an earlier release wrote read as approvals. Both plugins refuse to boot when the confirmation store is the approval store. Without `confirmations`, a `confirm` tool is refused as before, and the message names the option to set.
