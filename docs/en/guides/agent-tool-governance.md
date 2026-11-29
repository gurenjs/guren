# Control and Audit Agent Tool Access

Once routes are served as agent tools (see [Agent Interface](./agent-interface.md)),
four controls decide what an agent may do and keep a record of what it did:

| Control | What it decides | Section |
|---|---|---|
| Token scopes | Which tools a bearer token sees and may call | [Tokens and scopes](#tokens-and-scopes) |
| Approval gates | Which calls wait for a person you chose before they run | [Approval-gated tools](#approval-gated-tools) |
| Confirmation | Which calls ask the person the agent works for, in their client | [Asking the calling user](#asking-the-calling-user) |
| Audit trail | Where every call and every refusal is recorded | [The audit trail](#the-audit-trail) |

Token scopes are required: a token with none sees no tools at all. Below, a *principal* is the identity a call runs as: the user a token or session belongs to, or a service for a token with no user. Approval gates, confirmation and the audit trail are optional, and each works without the others.

## Tokens and scopes

**An existing `['*']` token grants no agent tools.** Only `tool:` and `tools:`
abilities are read as tool scopes; every other ability, including the default
`['*']` an `ApiToken` carries, matches nothing here. This is deliberate: an
app declaring its first `.agent()` route must not hand its whole agent surface
to every token issued before agent tools existed. Access to the agent surface
is granted explicitly or not at all.

The reverse holds too. **A token whose abilities are all `tool:` and `tools:`
entries authenticates only the tool calls it reaches through the agent
surface.** Sent straight to a route, with the token guard of `useTokens()` or
behind `createBearerTokenMiddleware`, it answers as unauthenticated, since no
route checks tool scopes. The MCP endpoint itself is the exception: it judges the
scopes, so app-wide authentication middleware in front of it accepts the token
there. A token that also carries an ordinary ability (or
`['*']`) is an API token as well, and authenticates routes as before.

Four scope forms, and no more:

| Scope | Grants |
|---|---|
| `tool:posts.store` | exactly that one tool |
| `tools:read` | every tool whose resolved [`readOnlyHint`](./agent-interface.md#annotations) is true |
| `tools:posts.*` | every tool named `posts.…` (the dot is part of the match, so not `posts` itself) |
| `tools:*` | every tool |

Scopes are additive and there is no deny form. A tool the token's scopes do not
cover is **absent from `tools/list`**, not merely refused, so an ungranted
catalog cannot map your write surface for a read-only agent.

### Issuing a token

```bash
bunx guren token:issue --name blog-reader --user 42 --tools 'tools:read' --expires 30d
```

```
✔ Issued token "blog-reader" for user 42.

Token (shown once — it is stored hashed and cannot be recovered)
  1|xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx

Expires  2026-09-29T09:00:00.000Z
Abilities  tools:read
Granted tools
  read: posts.index, posts.show
  write: (none)
```

An agent that also writes gets its own token, rather than a wider scope on
this one:

```bash
bunx guren token:issue --name blog-writer --user 42 --tools 'posts.store' --expires 30d
```

`--tools` accepts shorthand: a bare name becomes `tool:<name>`, `posts.*`
becomes `tools:posts.*`, `read` becomes `tools:read`, `*` becomes `tools:*`.

| Option | Meaning |
|---|---|
| `--name` | Required. How the token is identified when someone revokes it. |
| `--user` | Required. The user ID the token authenticates as. |
| `--tools` | Required. Comma-separated scopes. |
| `--read-only` | Restrict the grant to read-only tools. |
| `--expires` | `30d`, `12h`, `45m`. Omit for a non-expiring token. |
| `--allow-unmatched` | Accept a scope matching no current tool. |
| `--yes` | Required to accept `tools:*`. |
| `--json` | Emit the issued token as JSON, warnings included. |

The command refuses more than it warns, because a typo on a credential command
line is cheapest to fix while you are still looking at it:

- **A scope matching no current tool is refused.** It is either a typo or a
  *latent grant*: a stored pattern that would activate, with nobody's consent,
  the moment a matching tool is added. `--allow-unmatched` overrides it and
  warns about exactly that.
- **`tools:*` needs `--yes`.** It grants every tool the app exposes now and
  every one it gains later, destructive ones included.
- **`--read-only` stores concrete entries.** The grant is expanded at issuance
  and written as `tool:<name>` entries, never as the pattern. The grammar has
  no "read-only subset of `posts.*`" form. That is fail-closed: a write tool
  added to the `posts.` family later joins no stored entry. Under `--read-only`
  an unmatched scope is refused even with `--allow-unmatched`, since it could
  never grant anything at any later point.

Two issuance-time warnings, neither of them a refusal:

- a token that never expires stays valid until someone revokes it by hand
- a token granting **both** read and write tools is the shape the known
  injection incidents took: an agent that reads attacker-influenced content and
  can also write it back can be steered by that content. Split the two across
  separate tokens where you can.

### What an OAuth client asks for

This grammar is your application's, not the MCP specification's, so a generic
client cannot guess it and sends no scope at all. A
`guren cloudflare:build --mcp-oauth` worker therefore advertises what it
accepts, in the two documents the specification tells a client to read: the
`scope` on the 401 `WWW-Authenticate` challenge, and Protected Resource
Metadata (RFC 9728). Both carry `tools:read`.

That value is the coarse read scope on purpose. A conforming client requests
everything the field lists, and the field is specified to carry the minimum
that basic functionality needs, so listing `tools:*` there would have every
client ask for your whole tool surface. The wider `tools:*` stays advertised in
the authorization server metadata (RFC 8414), which no client reads to *choose*
a scope, for anyone inspecting what the server accepts.

A client that ignores all of it and still sends nothing reaches the consent
screen with a default applied, so it is never offered an empty page. Widening
to a write tool needs that tool's exact name, and a read grant cannot reveal
one: a tool outside the grant is absent from `tools/list`, and
[`guren_preflight`](./agent-interface.md#rehearsing-a-call-over-mcp) refuses it too. Read the name from `bunx guren tool:list` and
re-authorize with `tool:<name>`.

A token calls only the tools its own `scope` names. A client can narrow one
by sending `scope` on the token request (the authorization code exchange or a
refresh), and the token keeps the granted entries that request names, compared
as written. A refresh that sends the advertised `tools:read` against a grant
stored as `tool:<name>` entries therefore keeps none.
`@cloudflare/workers-oauth-provider` 1.2.0 and later refuse that request with
`invalid_scope`; an older provider returns `scope: ""` and a token that can call
nothing. To refresh without losing what the
user consented to, send no `scope`, or the one the token response returned.

## Approval-gated tools

Some actions should not happen because an agent asked. Mark the route, and a
call becomes a request for a human instead of an execution:

```ts
router
  .delete('/posts/:id', { params: PostIdParamSchema }, [PostController, 'destroy'])
  .name('posts.destroy')
  .agent({ description: 'Delete a post.', approval: 'required' })
```

The first call is refused. Nothing runs, a pending record is created, your
approvers are notified, and the agent is handed the request id:

```json
{
  "status": "pending",
  "requestId": "8f0c…",
  "tool": "posts.destroy",
  "requestedAt": "2026-09-01T12:00:00.000Z",
  "expiresAt": "2026-09-01T13:00:00.000Z",
  "executed": false,
  "pollWith": "guren_approval_status"
}
```

Once a human approves the record, the agent repeats **the same call with the
same arguments** and it goes through — once. Repeating it is the caller's job
here; an agent your own application hosts retries automatically from a durable
ledger of its own (see [Durable Agents](./durable-agents.md)).

### Configuring the queue

There is no default store. Where pending approvals live is your decision, for
the same reason the [audit trail](#writing-the-trail-down) has no default sink: this endpoint runs on Workers
and Lambda, where a framework that quietly fell back to process memory would
approve a record the next isolate has never heard of.

```ts
import { AgentApprovalRequested } from '@guren/core'
import { mcpPlugin } from '@guren/plugin-mcp'

mcpPlugin({
  approvals: {
    store: new DrizzleApprovalStore(db),
    notify: (request) => notifications.sendToMany(admins, new AgentApprovalRequested(request)),
    ttlMs: 60 * 60 * 1000,
  },
})
```

`DrizzleApprovalStore` is not part of the framework: [`examples/agents`](https://github.com/gurenjs/guren/blob/main/examples/agents/app/Services/DrizzleApprovalStore.ts) carries one to copy. `store` implements `AgentApprovalStore`:

| Method | What it does |
|---|---|
| `create(request)` | Persist a new pending request |
| `find(id)` | The request with this id, or `null` |
| `findMatch({ tool, fingerprint, principalKey })` | The **unconsumed** record for this exact call, whatever its status; the most recent when several match |
| `consume(id)` | Spend the approval, returning whether *this* call won it |

Two guarantees an implementation owes:

- **`consume` must be a compare-and-set**: set `consumedAt` only if it is not
  already set, and answer `false` when it was. Two concurrent calls will find
  the same approved record, and an unconditional write hands the approval to
  both.
- **`findMatch` filters neither expiry nor status.** The framework judges both,
  so a store that judged them too would be a second copy of the rule: the copy
  that fails open, because a comparison it forgets is an approval granted last
  month letting a call through today.

`notify` hands the request over and you decide who hears about it: the
framework never picks approvers, because it cannot see your list.
`AgentApprovalRequested` is a ready-made notification for the common case, and
you can subclass it or send anything else. The record is persisted *before*
`notify` runs and is not awaited afterwards, so a mail channel that is down
costs an approver an email, never the request. The failure is logged with the
request id in it. A channel still delivering when the response goes out is not
dropped either: on Workers its promise is handed to the request's `waitUntil`,
which is what lets a webhook or an SMTP handshake finish.

Resolving a request is your application's job, over your own storage: set
`status` to `'approved'` or `'rejected'`, with `resolvedAt` and `resolvedBy`.
The framework offers no `approve()`, because approving is a human action taken
through an interface it cannot see.

### The rules the gate enforces

- **An approval is bound to the arguments.** Approving `posts.destroy {id: 5}`
  does not authorize `{id: 9}`. Key order and nesting do not change the match;
  types do, so `{id: 5}` and `{id: '5'}` are different calls. The match is an
  HMAC-SHA256 of a canonical form of the **raw** arguments, under a key derived
  from `APP_KEY`: the stored record carries the fingerprint and the
  [*redacted*](#redaction) copy of the arguments, and without the key nobody
  reading the store can test guesses for a masked value against it. An app with
  no valid `APP_KEY` falls back to a plain SHA-256, which still matches calls
  but leaves a low-entropy masked value (a PIN, a short password) guessable
  from the store.
- **An approval is single-use, and it expires.** One call goes through; the
  next is a fresh request. Past `expiresAt` the record authorizes nothing.
- **An approval is bound to the caller.** Another principal's approval
  authorizes nothing, even for the same arguments.
- **The approval is spent before the call is dispatched.** A call that then
  fails has still spent it: approve again rather than have a destructive action
  run twice on one approval.
- **Repeating a pending call does not re-file it.** The same request id comes
  back and your approvers are not notified a second time.
- **A rejected call is not re-asked.** The refusal says `"status": "rejected"`,
  so an agent can tell it from a wait worth polling. After the record expires,
  asking again is a new question.

### Rotating `APP_KEY`

A new record's fingerprint is always taken under the current `APP_KEY`. The
gate also looks a call up under each key in `APP_PREVIOUS_KEYS` and under the
plain SHA-256, so a request filed before a rotation still matches after it. Put
the old key in `APP_PREVIOUS_KEYS` when you rotate, and keep it there until the
longest `ttlMs` has passed. Rotating or removing `APP_KEY` without listing the
old key leaves every live approval unmatched: an approved call queues again as
a fresh request, and one still pending can be approved but never spent. Each
listed key costs one more `findMatch` on a call the store has no record for.

### `guren_approval_status`

The endpoint adds a second tool of its own when a queue is configured. Pass the
`requestId` from a refusal:

```json
{ "name": "guren_approval_status", "arguments": { "requestId": "8f0c…" } }
```

```json
{
  "requestId": "8f0c…",
  "status": "approved",
  "tool": "posts.destroy",
  "requestedAt": "2026-09-01T12:00:00.000Z",
  "expiresAt": "2026-09-01T13:00:00.000Z",
  "resolvedAt": "2026-09-01T12:04:11.000Z",
  "resolvedBy": "ops@example.com",
  "executed": false
}
```

Reading a status performs nothing: `"approved"` means "call it again now". It
counts against the token's read budget, like `guren_preflight`, so polling in a
tight loop throttles.

A caller may read only the status of a request **it** created. Another
principal's id answers exactly as an unknown id does. Otherwise the tool would
be a way to enumerate what your colleagues are waiting to have approved. Your
audit trail keeps the distinction the caller does not get; a status check is an
ordinary invocation recorded under `guren_approval_status`.

`bunx guren check` fails a route declaring `approval: 'required'` when it can
see your `mcpPlugin({ … })` call and finds no `approvals` in it: without a
queue the tool is not guarded, it is uncallable.

## Asking the calling user

`confirm` asks the person an agent is working for, in their own client, before
the call runs:

```ts
router
  .delete('/posts', [PostController, 'destroyMany'])
  .name('posts.destroyMany')
  .agent({ description: 'Delete every draft post.', confirm: { message: 'This deletes every draft post.' } })
```

The answer comes from the client. A host that cooperates shows the question to
a person, and one that does not can answer in their place, so a confirmation
is not authorization. Keep a call its caller must not be able to approve on
[`approval: 'required'`](#approval-gated-tools), where someone your application
chose answers. Both can sit on one route: the caller is asked first, and an
approval request is filed only for a call they agreed to.

`confirm: true` asks `Run "<tool name>"?`. Either way the client shows the
question with the tool's name and its arguments, masked by the route's
[`redact`](#redaction) list.

### What the caller sees

Over MCP the endpoint answers the call with a form in place of a result. The
client shows it and repeats the call with the answer:

- **Agreed.** The action runs for the arguments the person saw. A retry with
  other arguments is asked about again.
- **Declined, cancelled, or returned with the box unticked.** The call ends as
  a refusal and nothing runs.

Before anyone is asked, the call is rehearsed the way
[`guren_preflight`](./agent-interface.md#rehearsing-a-call-over-mcp) rehearses
one. A call the route's middleware or validation refuses comes back with that
refusal and no question, so a malformed call never puts a prompt in front of a
person. The route's middleware therefore runs for the rehearsal and again for
the confirmed call: a rate limiter of your own on the route counts both.

An agreement is valid for ten minutes and is not single-use, so a client that
repeats the confirmed call within that time runs it again. The question is
signed with a key derived from `APP_KEY` and bound to the caller. Nothing is
stored, any instance verifies what another one sent, and rotating `APP_KEY`
makes pending questions be asked again.

### Who can be asked

| Caller | With `confirm` |
|---|---|
| MCP client on protocol `2026-07-28` that declares form elicitation | Asked |
| MCP client on an earlier protocol version, or without form elicitation | Refused, with a message naming the reason |
| A view in an [MCP Apps](./mcp-apps.md) host | As the endpoint: asked or refused through the host |
| [In-process agents](./ai-agents.md) running in a conversation | Asked in the conversation (see [Asking in a conversation](#asking-in-a-conversation)) |
| In-process agents bound to a user, with no conversation | Asked later through a confirmation store when one is configured, else refused (see [Asking later](#asking-later)) |
| In-process agents bound to a service, and [durable agents](./durable-agents.md) | Refused: no user to ask. Use [`approval: 'required'`](#approval-gated-tools) for a person to answer |
| WebMCP (`@guren/plugin-webmcp`) | The tool is not registered, whatever `expose` says |
| `bunx guren tool:call` | Asked in a terminal. Elsewhere refused unless you pass `--confirm` |
| `app.agent().call()` in tests | Throws unless the test passes `{ confirm: true }` |

The tool stays in `tools/list` for a client that will be refused. Adding
`confirm` therefore takes the tool away from every client that cannot ask. If
reach matters more than the question, leave `confirm` off.

An app with no valid `APP_KEY` cannot sign the question. It warns at boot and
refuses every call to a `confirm` tool.

### Asking in a conversation

When an in-process agent runs as a user in a conversation (`prompt()` or
`stream()` with `conversation`), the user is reading it, so the question goes
there. A queued run, a service principal's run and an agent with an `output`
schema take the path in [Asking later](#asking-later) instead. The turn
ends on the question, stored in the conversation and shown by `useChat` as a
tool part in the `approval-requested` state. The route's rehearsal runs first,
so a call the route would refuse is answered with that refusal instead.

The user's answer is the next turn, passed in place of a message:

```ts manual
await ai.agent(SupportAgent).as(user).continue(conversationId).stream({ approval: approvalId, approved: true })
```

`approval` is the request's `approvalId`, and it must be waiting in that
conversation, which only its owner can continue. When the model asked several
questions in one step, pass an array with one answer for each. An approved call
runs for the arguments the model asked with. A declined one runs nothing, and
the model reads the refusal.

The answer and the approved calls' results are stored as soon as those calls
have run, before the model is called again. If the model then fails, the
answer is already spent, and the conversation carries on from the stored
results with the next message. An answer is not claimed atomically, though:
two deliveries of the same answer that arrive together both run the call, so
disable the buttons once one is pressed.

### Asking later

An in-process agent running with no conversation has nobody to show the
question to. Give `aiPlugin()` a confirmation store, and when the agent runs as
a user (`as(user)`), a call to a `confirm` tool waits for that user instead of
being refused:

```ts manual
aiPlugin({ confirmations: { store: confirmationStore, notify: tellTheUser } })
```

The store has the shape of an [approval queue](#approval-gated-tools) store,
and the flow is the same: the call files a record and `notify` tells the user.
The user then answers in your app, and the next identical call runs once.

A run bound to a service principal, and a durable agent, which runs as its own
service principal, have no user to ask, so they are still refused. Declare
`approval: 'required'` for a tool such an agent needs a person to answer.

Three rules keep the two kinds of record apart:

- Give confirmations their own store. Passing the approval store fails at boot,
  since one store would let users approve their own calls.
- A confirmation record carries `kind: 'confirmation'`, and your store must
  persist it.
- In the route that records the answer, check
  `agentConfirmationAnswerableBy(record, user)` first. It accepts only a
  confirmation record that was asked of that user.

For a tool that also needs approval, the user is asked first. Their answer is
used only once the approver has answered too.

In the [audit trail](#the-audit-trail), the question and a declined answer are
each a denial with reason `confirmation`. `guren_preflight` reports
`confirmation: 'required'` for such a tool, and its `allowed` then covers the
rehearsal only.

## The audit trail

Every invocation and every denial is emitted as a framework event, so you
forward them wherever you already forward events.

| Event | When | Carries |
|---|---|---|
| `AgentToolInvoked` | the call reached the application | `principal`, `tool`, `arguments`, `status`, `durationMs`, `surface` |
| `AgentToolDenied` | Guren refused the call before building any HTTP request | `principal`, `tool`, `arguments`, `reason`, `surface` |

`reason` is one of `'auth'`, `'scope'`, `'approval'`, `'rate-limit'`,
`'confirmation'`: exactly the checks that precede the request. **A policy
denial is not one of them:** policies evaluate inside the dispatched request,
so it arrives as an `AgentToolInvoked` with status `403`. A denial carries no
status or duration because the route's action never ran.

`principal` is who the call ran as, `{ kind: 'user' | 'service', id }`, or
`null` when nobody authenticated. `surface` is where it arrived from: `mcp`
(this endpoint), `dev-mcp`, `cli` (`guren tool:call`), `webmcp` (an in-browser
session), `durable` (an agent the app hosts) or `in-process`
(`@guren/plugin-ai`).

A `guren_preflight` call is recorded like any other invocation, under
`tool: 'guren_preflight'`. An agent probing what it is allowed to do is
exactly what a trail wants to show. The tool it checked gets no record of its
own, because nothing was invoked. A refusal is recorded the same way, as an
`AgentToolDenied` for `guren_preflight`: naming the checked tool instead would
make a refused rehearsal indistinguishable from a refused real call to a
mutating tool. The tool that was probed is in the record's arguments.

```ts
// app/Providers/EventServiceProvider.ts (or wherever you register listeners)
import { AgentToolInvoked, AgentToolDenied, createFacades } from '@guren/core'

const { Events, Log } = createFacades(app.container)

Events.on(AgentToolInvoked, (event) => {
  Log.info('agent tool invoked', {
    tool: event.tool,
    principal: event.principal?.id,
    status: event.status,
    durationMs: event.durationMs,
    arguments: event.arguments,
  })
})

Events.on(AgentToolDenied, (event) => {
  Log.warn('agent tool denied', { tool: event.tool, reason: event.reason })
})
```

An event manager has to be bound for any of this to happen: register
`EventServiceProvider` (or your app's own event provider) alongside
`mcpPlugin()`. Without one the plugin warns at boot and emits nothing.

### Writing the trail down

The events fire whether or not anything records them. To keep a durable trail,
configure a sink on the plugin:

```ts
import { mcpPlugin } from '@guren/plugin-mcp'

createApp({
  providers: [
    EventServiceProvider,
    mcpPlugin({
      audit: { file: 'storage/logs/agent-audit.log', days: 30 },
    }),
  ],
})
```

One JSON record per line, rotated daily into `agent-audit-YYYY-MM-DD.log`
beside the path you name, with files older than `days` swept on rotation
(14 by default). `file` is resolved by the filesystem, so give an absolute path
or one relative to the process's working directory. It is not resolved against
an application root.

For anywhere other than a file, pass a function instead:

```ts
mcpPlugin({
  audit: {
    sink: async (record) => {
      await auditStream.write(record)
    },
  },
})
```

A sink that throws is warned about and does not fail the tool call it was
recording. A sink still writing when the response goes out is not dropped
either: on Workers its promise is handed to the request's `waitUntil`, which is
what lets a D1 write finish.

Configuring a sink also covers `bunx guren tool:call`. That command boots your
application, so it finds the trail the application configured and writes to it
(one record per call, `surface: 'cli'`, arguments masked by the same
`.agent({ redact })` list, alongside your MCP records rather than in a second
file). It is worth having: a call from a terminal runs as whoever [`--as`](./agent-interface.md#as-bypasses-authentication) names,
with no credential to verify, which is exactly the kind of write an audit trail
is for.

A `bunx guren tool:call --preflight` is recorded as `guren_preflight`, exactly
as a rehearsal over MCP is, with the tool it checked in the arguments. The
handler did not run, so a record naming that tool would read as a call that
completed. If your application's `@guren/core` predates preflight support it
runs the call for real (the command warns about that), and the record then
names the tool that actually executed.

`tool:call` records only invocations, never denials. The denial reasons
name checks an adapter runs before sending a request, and this one runs none.
It holds no token and dispatches straight into the app. A 401 or a 403 your
application answers with is a response, so it is recorded as an invocation
carrying that status, the same as everywhere else. The principal is the user
`--as` named, or `null` when it named nobody; `abilities` is absent, because
there is no token whose abilities they could be.

An application with no sink configured records nothing here either, and the
call still runs and reports normally.

**The sink is opt-in on purpose.** The endpoint runs on Workers, where there is
no writable filesystem, and on Lambda, where it is ephemeral. A framework that
started appending on its own would give you a trail that quietly degrades per
deployment while the configuration looks identical. An audit trail is only
worth something if you know whether it is complete, so Guren makes you say
where it goes.

### Reading the trail

```bash
# The last 50 records
bunx guren tool:log

# Follow, including the rollover into tomorrow's file
bunx guren tool:log --tail

# Only denials, only this tool, only the last two hours
bunx guren tool:log --denied
bunx guren tool:log --tool posts.store --since 2h -n 200

# Raw records, one per line, for piping
bunx guren tool:log --json | jq 'select(.status >= 400)'
```

| Option | Meaning |
|---|---|
| `--file <path>` | Base path of the trail (default `storage/logs/agent-audit.log`) |
| `--tail`, `-f` | Follow as records arrive |
| `--tool <name>` | Only this tool |
| `--surface <s>` | Only `mcp`, `dev-mcp`, `cli`, `webmcp`, `durable`, or `in-process` |
| `--denied` | Only denials |
| `--since <duration>` | Only records newer than `30m`, `2h`, `7d`… |
| `-n <count>` | How many records (default 50) |
| `--app <dir>` | Application root the base path is resolved against |
| `--json` | One raw record per line |

`tool:log` boots nothing. An audit trail has to be readable when the
application it records is not startable. It reads across the rotation set
newest-file-first, so `-n` spanning a midnight boundary works, and applies
`-n` **after** filtering: `--denied -n 50` is the last fifty denials, not the
denials among the last fifty records.

If there is no trail, the command says so and prints the configuration line to
add rather than an empty list. An empty listing here would read as "no agent
touched this application", which is exactly the wrong conclusion to draw from a
sink that was never wired.

### Redaction

`event.arguments` is masked before the event is constructed. Two sources are
unioned: a built-in list of sensitive key fragments every app gets without
asking (`password`, `passphrase`, `secret`, `token`, `apikey`, `authorization`,
`credential`, `cookie`, `session`, `privatekey`, `pwd`, `jwt`) and the route's own
`redact` metadata.

```ts
router
  .post('/integrations', { body: CreateIntegrationSchema }, [IntegrationController, 'store'])
  .name('integrations.store')
  .agent({
    description: 'Connect an external integration.',
    redact: ['webhookUrl'],
  })
```

Matching is blunt on purpose, in the safe direction:

- a key matches when its **lowercased, separator-stripped name contains** a
  fragment, so `apiKey`, `api_key` and `x-api-key` are all covered by `apikey`
- the same containment applies to entries you declare, so `redact: ['id']` also
  masks `userId`
- the key decides before the value's shape does: a nested object under a key
  named `token` is masked whole, not walked

Masked values are replaced with `[REDACTED]`. The walk is total (a cycle
becomes `[Circular]` and an absurdly deep payload `[Truncated]`) because it
runs while recording that something happened, including denials taken before
your route's own validation.

## Related

- [Agent Interface](./agent-interface.md): declaring, testing and serving the tools these controls apply to
- [API Tokens](./api-tokens.md): the token store and the abilities a token carries
- [Events](./events.md): listener registration for the audit events
- [Durable Agents](./durable-agents.md): an agent your app hosts, which retries an approved call from its own ledger
