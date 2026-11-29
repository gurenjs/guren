# RFC: Confirmation for In-Process and Durable Agents

**Author:** 7nohe
**Date:** 2026-11-29
**Status:** Accepted (2026-11-29; the deciding maintainer explicitly approved the
proposal and shortened the standard discussion period before implementation.)

Follows RFC 0042 Open Question 5.

## Problem

RFC 0042 gave a route `.agent({ confirm })`: before the tool runs, the user the
caller acts for is asked, and the call runs only on a yes. The App MCP endpoint
asks through form elicitation. Every other surface that goes through the
invocation pipeline refuses the call (RFC 0042 §2.5):

| Surface | With `confirm` today |
| --- | --- |
| In-process agents (`appTools()`, `@guren/plugin-ai`) | Refused with reason `confirmation` |
| Durable agents (`@guren/plugin-agents`) | Refused with reason `confirmation` |

So an author who declares `confirm` on `orders.cancel` loses the tool from
every agent the application runs itself. The refusal is safe, but it pushes
the author to one of two worse choices: drop `confirm`, which lets the
in-process chat cancel an order without asking, or move the tool behind
`approval: 'required'`, which sends the question to an operator instead of the
user who asked for the cancellation.

Two situations need an answer, and they differ in whether anyone is present
when the model calls the tool:

- **A person is in the conversation.** A `useChat` page streams
  `ai.agent(SupportAgent).as(user).stream(message, { conversation })`. The user
  is reading the stream and can press a button.
- **Nobody is present.** `queue()`, `broadcast()` and `prompt()` without a
  conversation run on a worker or in a request handler with no page, and a
  durable agent wakes on a schedule. The user the run acts for exists, but can
  only answer later.

The AI SDK (7.0.107, the version `@guren/plugin-ai` installs) already has the
first half as `toolApproval`: a tool call becomes a `tool-approval-request`
part, `useChat` shows it as a tool part in state `approval-requested`, and the
call runs once a `tool-approval-response` with `approved: true` is added to the
messages. `@guren/plugin-ai` stores and restores those parts
(`ui-messages.ts`) but never asks for one. The approval queue
(`AgentApprovalStore`, RFC 0016 §5.4) already has the second half's mechanics:
a pending record, a notification, an answer given later in the application's
own UI, and a call that spends the answer by matching its fingerprint. What it
does not have is the right person: an approval is answered by an approver, and
a confirmation must be answered by the principal.

## Proposed Solution

Two confirmers, chosen per call by whether the run has a conversation a person
can answer in:

| Run | Confirmer | Without it |
| --- | --- | --- |
| `stream()` or `prompt()` with a conversation | **Live**: an AI SDK tool approval in the conversation (§1) | n/a |
| `queue()`, `broadcast()`, `prompt()` with no conversation, durable agents | **Deferred**: a confirmation record the principal answers later (§2) | Refused, as today, with a hint naming `confirmations` |
| `as(null)` | None | Refused, as today |

**Amended in implementation:** durable agents ~~are deferred~~ stay refused, and
so does an in-process run bound to a service principal. A durable agent runs as
its own service principal (`service:agent:<name>:<instance>`), so a deferred
record would be addressed to the agent, and no person passes
`agentConfirmationAnswerableBy()` for it: the call would wait forever. Deferral
needs a user principal to ask. A durable agent that needs a person's answer uses
`approval: 'required'`; asking the user a durable agent acts for would need that
user on the call, which is a design of its own.

Both end in the same pipeline input RFC 0042 defined:
`AgentInvocation.confirmed`, the fingerprint of the arguments the user agreed
to. The pipeline's confirmation step does not change, so the guarantees of RFC
0042 §2.2 hold on every surface: an answer given for other arguments confirms
nothing, and a call the route's middleware or validation would refuse reaches
nobody as a question.

The MCP endpoint, `guren tool:call`, `TestApp.agent().call()` and WebMCP are
unchanged.

### 1. Live confirmation in a conversation

#### 1.1 Asking

`appTools()` marks each tool whose derived tool declares `confirm`. When
`bindAgent()` builds the `ToolLoopAgent` for a run with a conversation, it adds
a `toolApproval` entry for each marked tool:

```ts
toolApproval: {
  [toolName]: async (input) => {
    // The rehearsal RFC 0042 §2.2 runs before asking, through the same pipeline.
    const verdict = await pipeline.invoke({ tool, args: input, preflight: true })
    if (!rehearsalPassed(verdict)) return 'not-applicable'
    return { type: 'user-approval', reason: tool.confirm.message ?? `Run "${tool.toolName}"?` }
  },
}
```

- A rehearsal that fails returns `'not-applicable'`. The SDK then calls
  `execute`, the pipeline refuses the call with the route's own status, and the
  model reads that refusal instead of a question nobody should answer.
- A rehearsal counts against the run's call budget (60 a minute), as
  `guren_preflight` does on the MCP endpoint, so asking costs one extra call.
- Entries are added only for tools `appTools()` returned. A tool the class
  defines itself gets no entry, and `AgentCallSettings` gains no `toolApproval`
  key in this RFC, so the framework's entries are the only ones.

The run ends on the approval request, as the SDK ends any step waiting for one.
`stream()`'s `onEnd` and `prompt()`'s `persistTurn` store the turn with the
`tool-approval-request` part, and `history()` restores it as a tool part in
state `approval-requested` (already implemented in `toUIMessages()`).

#### 1.2 Answering

A new input type for `stream()` and `prompt()`:

```ts
export interface AgentAnswer {
  /** The `approvalId` of a `tool-approval-request` in this conversation. */
  approval: string
  approved: boolean
  /** Shown to the model with a denial. */
  reason?: string
}

interface BoundAgent<T extends Agent> {
  prompt(input: string | AgentAnswer, options?: PromptOptions): Promise<AgentResponse<…>>
  stream(input: string | AgentAnswer, options?: PromptOptions): Promise<Response>
}
```

Given an `AgentAnswer`, `run()`:

1. Requires a conversation, and loads it through `loadConversation()`, so the
   principal and agent checks that guard `continue()` guard this too.
2. Finds the `tool-approval-request` with that `approvalId` in the stored
   messages, and refuses an id that is absent, already answered, or followed by
   a later turn. The refusal is an error thrown before any model is called,
   like a refused conversation.
3. Appends a `tool` message with the `tool-approval-response` and calls the
   loop with no new user message, the way `continueCall` resumes a paused turn.

The chat scaffold's `ChatTurnSchema` becomes a union of
`{ conversation, message }` and `{ conversation, answer: { approval, approved } }`,
and `AgentChat` renders **Run it** and **Cancel** on a tool part in
`approval-requested` state, sending the answer through the same route. ~~`useChat`'s
`addToolApprovalResponse` is not used: the transport sends one new message per
turn because the server replays the stored history, and an answer is one more
such message.~~
**Amended in implementation:** `AgentChat` records the answer with
`addToolApprovalResponse()` and sends once every question of the step has one
(`sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses`,
re-exported from `@guren/plugin-ai/client`). The transport still sends no
history: it reads the answers off the last assistant message and posts
`{ conversation, answers }`. The body schema is `ChatRequestSchema`, a union of
`ChatTurnSchema` and the new `ChatAnswerSchema`, so a controller written
against `ChatTurnSchema` keeps compiling.

#### 1.3 Executing an approved call

The SDK passes nothing to `execute` that says the call was approved
(`ToolExecutionOptions` carries `toolCallId`, `messages`, `abortSignal`,
`context`). So `run()` passes the answer to the run's `appTools()` executor
itself: the `toolCallId` of the approved request, read from the stored
`tool-approval-request` in step 2. `execute` sets `confirmed` to the
fingerprint of its own arguments only when its `toolCallId` is the approved
one. A call the model makes again with other arguments, or another call in the
same step, is asked about anew.

**Amended in implementation:** the mark carries the fingerprint of the stored
request's arguments, and `execute` runs confirmed only when its own arguments
fingerprint the same, so a reused or duplicated `toolCallId` confirms nothing.
Every mark an answer adds is removed when the answering run ends, whatever it
comes to.

**Amended in implementation**, from review:

- The live confirmer asks only in a run bound to a user principal, whose class
  has no `output` schema (a turn ending on a question has no output to parse),
  and that is not a worker's `queue()` or `broadcast()` run. Every other run
  takes §2's path.
- A step may ask several questions at once, and the SDK resumes only once each
  is answered. `prompt()` and `stream()` therefore take `AgentAnswer |
  readonly AgentAnswer[]` and refuse a set that leaves one of the step's
  questions unanswered, naming it.
- An answer is accepted only for a question a `confirm` tool of this agent's
  `appTools()` asked, never for a provider-executed tool's.
- `continueWhen` does not continue a turn that ended on a question.
- A single-use answer rests on the stored conversation, which has no
  compare-and-set: two deliveries of one answer that load the conversation
  before either stores its turn both run the call. A turn that fails after the
  call ran is covered: the answer and the approved calls' results are stored in
  the first step's `prepareStep`, which runs after those calls and before the
  first model call, so a later failure leaves a whole call and result behind
  and the answer spent. This is the one turn that stores something when it
  fails, against RFC 0029's rule that a failed turn stores nothing. See Open
  Question 5.

Why the approval is trusted without `experimental_toolApprovalSecret`: the SDK
secret guards against a client that sends a forged history. Here the client
sends only an approval id and a boolean; the request it names is read from the
conversation store under the principal that owns the conversation, and the
arguments are the stored ones. A forged id finds nothing.

### 2. Deferred confirmation

#### 2.1 The record

A deferred confirmation is a record in a **confirmation store**, configured
apart from the approval queue:

```ts
aiPlugin({
  approvals: { store: approvalStore, notify: notifyApprovers },
  confirmations: { store: confirmationStore, notify: notifyThePrincipal },
})
```

**Amended in implementation:** only `aiPlugin()` takes `confirmations`. The
proposal also showed `agentsPlugin({ confirmations })`, dropped for the reason
in the amendment under the table above.

The store has the `AgentApprovalStore` interface, so an existing table
implementation serves for both, and the record is an `AgentApprovalRequest`.
Two rules keep a confirmation from ever passing for an approval:

- **A separate store.** The plugin refuses at boot a `confirmations.store`
  that is the same object as `approvals.store`. Two instances over one table are
  not caught by that check, which is why the second rule exists.
- **A separate fingerprint.** Confirmation fingerprints are keyed under the
  purpose `agent-confirmation` (`AGENT_CONFIRMATION_KEY_PURPOSE`), and the
  canonical string they hash is prefixed with `confirmation\0`, so a record of
  one kind never matches a call of the other, keyed or not. An app with no
  `APP_KEY` still writes distinct fingerprints.

#### 2.2 Asking

The pipeline's confirmation step gains one branch. When the call carries no
`confirmed` fingerprint, the rehearsal passes, and the surface passed a
`confirmations` context, it runs the approval gate's logic against the
confirmation store instead of denying outright (`gateConfirmation()`, sharing
`gateApproval()`'s match, create, notify and consume):

- No matching record: one is created, `notify` is called once without being
  awaited, and the call is denied with reason `confirmation` and
  `body: { status: 'pending', requestId, expiresAt }`.
- A pending or rejected match: denied with that status, and nobody is notified
  again.
- An approved, unconsumed, unexpired match: ~~consumed (compare-and-set), and the
  call goes on to the approval gate, which judges `approval: 'required'` on its
  own store.~~
  **Amended in implementation:** held, and the call goes on to the approval
  gate, which judges `approval: 'required'` on its own store. The held record is
  spent (compare-and-set) only once that gate lets the call through, so a
  pending approval does not use up the user's answer and the user is asked once.
  A concurrent call winning the record at that point leaves the approval spent
  and the call refused, never run unconfirmed (`holdConfirmation()`).

A tool declaring both `confirm` and `approval: 'required'` is therefore asked of
the principal first and of an approver second, as on the MCP endpoint.

Without `confirmations`, the step denies as it does today, with the message
naming `aiPlugin({ confirmations })` or `agentsPlugin({ confirmations })`.

#### 2.3 Who answers

The framework does not ship an answer route, as it ships none for approvals.
It ships the rule the route must apply:

```ts
/** Whether `user` may answer this confirmation: only the principal it was asked of. */
export function agentConfirmationAnswerableBy(
  request: AgentApprovalRequest,
  principal: AgentPrincipal | null,
): boolean
```

It compares `agentApprovalPrincipalKey(principal)` with the record's
`principalKey` and is `false` for `null`.
**Amended in implementation:** and `false` for a record that is not a
confirmation. A confirmation record carries `kind: 'confirmation'`, which the
store must persist; an approval carries none. Without the check, a user could
answer their own approval request through the confirmation route wherever the
two stores share a table (Open Question 3). `notify` receives the record, whose
`principal` names who to tell.

#### 2.4 Spending the answer

- **In-process agents.** The model reads the pending denial as it reads a
  pending approval today (`{ denied: 'confirmation', message, approval: body }`
  from `toToolResult`). A later run, whether the user's next prompt or a
  scheduled one, that calls the tool with the same arguments spends the
  answer.
- ~~**Durable agents.**~~ **Amended in implementation:** not built; durable
  agents stay refused (see the amendment under the table in the introduction to
  this section). The design was: `tool-client.ts` maps a `confirmation` denial with
  `body.status === 'pending'` to `{ pending: true, requestId }`, as it maps an
  approval, and the ledger parks it. `checkPendingApprovals()` asks the
  confirmation store about such rows and retries an answered one.
  `onToolApprovalSettled` receives a new field, `kind: 'approval' | 'confirmation'`,
  so one hook covers both.

### 3. Packages and versions

| Package | Change |
| --- | --- |
| `@guren/server` (and `@guren/core`) | `gateConfirmation()`, `AGENT_CONFIRMATION_KEY_PURPOSE`, `agentConfirmationAnswerableBy()`, the `confirmations` pipeline option (minor) |
| `@guren/plugin-ai` | `toolApproval` for marked tools, `AgentAnswer`, `confirmations` (minor) |
| ~~`@guren/plugin-agents`~~ | ~~`confirmations`, the ledger's second store, `kind` on the settled event (minor)~~ No change: durable agents stay refused |
| `@guren/cli` | The chat scaffold's answer schema and buttons (minor). ~~A `guren check` warning when one plugin call passes the same identifier as `approvals.store` and `confirmations.store`~~ **Amended in implementation:** not built. Both plugins refuse one store object at boot, and a static reading cannot tell two instances over one table apart, which the record kind and fingerprints already keep apart |

## Alternatives Considered

**Route confirmations through the approval queue, with the requester as the
approver.** No new store, but one declaration would mean two things: `approval:
'required'` would be answered by an operator on one route and by the user on
another, depending on a setting the reader of the route does not see. It would
also let a principal approve a call that an operator was meant to approve,
which is the failure §2.1 exists to rule out.

**Ask on every surface through the deferred record, the chat included.** One
mechanism, but a user sitting in a chat would be sent a notification and an
answer page for a question the page could have shown. The SDK already renders
the live question, and the conversation store already holds it.

**Use `useChat`'s `addToolApprovalResponse` and the client's message list.**
That is the SDK's default, and it trusts the history the client sends, which
`@guren/plugin-ai` deliberately does not: a turn sends only its new message
(RFC 0029 §4, Streaming). Adopting it would mean signing approvals with
`experimental_toolApprovalSecret` to recover what the stored history already
gives.

**Keep refusing.** The current behaviour, and the fallback this RFC keeps for
every run with neither a conversation nor a confirmation store. It is the
reason authors leave `confirm` off.

## Migration Path

Additive. An application that configures neither a conversation nor
`confirmations` sees no change: a `confirm` tool is refused as it is today.

An application whose chat streams with a conversation starts asking instead of
refusing once it upgrades `@guren/plugin-ai`. Its own chat component, if it was
not scaffolded, shows the request as a tool part in `approval-requested` state
with no buttons until it sends an `AgentAnswer`. The changeset and the AI
agents guide say so. A scaffolded chat from an earlier release needs the same
two edits, which the guide lists.

## Open Questions

1. ~~**Re-evaluation on resume.** The SDK documents that it re-evaluates the
   approval policy before running a call reconstructed from history. If it
   calls the `toolApproval` function again on the resumed request, the
   rehearsal runs twice and meters twice. To measure in implementation; the
   function can return `'not-applicable'` for the approved `toolCallId`.~~
   **Resolved in implementation:** it does. `validateApprovedToolApprovals()` in
   ai 7.0.107 calls the policy again for every approved call and overrides the
   answer only on `denied`. The policy returns `'not-applicable'` for a
   `toolCallId` the answer marked, so the rehearsal runs once per question.
2. **`broadcast()` runs.** A broadcast run streams to a page that could answer
   live, but the run has no request to resume from. Deferred for now.
3. ~~**A shared table.** §2.1 catches one store object passed twice, not two
   store instances over one table. The fingerprint rule makes that harmless for
   matching, but `find(id)` would still return a record of the other kind to an
   answer route. Whether `AgentApprovalRequest` should carry `kind` is left to
   implementation.~~
   **Resolved in implementation:** it does (`kind?: 'confirmation'`), and
   `agentConfirmationAnswerableBy()` refuses any other record (§2.3).
4. **Expiry.** Approvals default to one hour. A confirmation addressed to a
   user who may read a notification the next morning might want longer.
5. **Single use of a live answer.** Above: the store cannot claim an answer
   atomically, so two deliveries arriving together both run the call. Closing
   that needs a claim on `ConversationStore`, a new store method. A turn that
   fails after the call ran is handled by storing early (§1.3 amendment).
   Measured on ai 7.0.107: on resume the approved call runs before the first
   step, reported by `onToolExecutionEnd` and not by `onStepEnd`, and the
   first step's `prepareStep` receives its result as `responseMessages`.
