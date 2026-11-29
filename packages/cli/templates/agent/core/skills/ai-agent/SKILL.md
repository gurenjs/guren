---
name: ai-agent
description: Write, wire and test an in-process AI agent with @guren/plugin-ai (app/Ai/Agents, config/ai.ts, appTools(), fakeAi()) when the app itself should call a model, including a streaming chat page ("add an AI feature", "summarize with an LLM", "chat with an AI", "chatbot").
---

# AI Agent Skill

An in-process agent is a class under `app/Ai/Agents` that calls a model configured in `config/ai.ts`. It reaches the application **only** through `appTools()`, which turns the app's `.agent()` routes into model tools and runs every call through the same pipeline as the MCP endpoint: scopes, the route's validation and policies, approvals, and the audit trail. Nothing about a route is written twice.

## Setup (once per app)

```bash
bunx guren add ai                       # config/ai.ts, the key in config/env.ts, aiPlugin(), conversation tables
bunx guren add ai --provider openai     # or gateway
```

It needs `config/env.ts`. The key is optional: the app boots without it and the first prompt fails. Do not remove the `if (!env.ANTHROPIC_API_KEY) throw` guard in `config/ai.ts`; without a key the provider SDK reads `process.env` and sends a blank key.

## Writing an agent

```bash
bunx guren make:ai-agent TicketDigest --tools tickets_index --output --test
```

`--tools` fails if no route derives a name, so expose the route first (the `agent-interface` skill). Then check the generated class:

```typescript
import { Agent, Output } from '@guren/plugin-ai'
import { z } from 'zod'

export class TicketDigest extends Agent<typeof TicketDigest.scopes> {
  static override agentName = 'ticket-digest'
  static override scopes = ['tool:tickets_index'] as const

  instructions = 'You write a short digest of the open support tickets for an operator.'
  output = Output.object({ schema: z.object({ summary: z.string() }) })

  override tools() {
    return this.appTools(['tickets_index'])
  }
}
```

Rules:

- **Keep `static agentName` pinned.** Fakes, audit lines, queued runs and stored conversations key on it; the class-name default changes under a minifier.
- **Scopes are `tool:<name>` entries**, one per tool. `tools:read`, `tools:*` and `tools:<prefix>.*` grow silently as routes gain `.agent()`, and a prefix only matches dotted names.
- **Keep `Agent<typeof X.scopes>` with `scopes ... as const`.** That type parameter is what makes an ungranted `appTools()` name a compile error. Run `bunx guren codegen` so `.guren/agents.gen.ts` types the names.
- **Tool names must match `[A-Za-z0-9_-]{1,64}`.** Anthropic and OpenAI reject `tickets.index`; set `agent: { toolName: 'tickets_index' }` on the route.
- **Prefer `appTools()` over a local `tool()`.** A local tool runs with its closure's authority: no scope, policy, approval or audit applies. Use one only for work no route does, and never for a Model write a route already performs.

## Calling it

```typescript
const user = await this.auth.userOrFail<{ id: number }>()   // a type argument with id; the default Authenticatable does not fit as()
const response = await this.make('ai').agent(TicketDigest).as(user).prompt('...')
response.output   // typed from `output`; response.text, steps, usage, finishReason
```

- `as(user)` makes every tool call a request as that user, so the route's policies decide. `as(null)` allows read-only tools only and fails at `as()` otherwise.
- Tool results are untrusted model input (a ticket body can carry instructions). The consequential action must be a gated route, never a local tool.
- Conversations: `prompt(input, { conversation: true })` starts one and returns `conversationId`; `.continue(id)` resumes it. Nothing is stored without asking. The tables hold transcripts as the model saw them: sensitive data.
- Chat: `.stream('answers' in turn ? turn.answers : turn.message, { conversation: turn.conversation ?? true, signal: this.request.raw.signal })` after `const turn = await this.validateBody(ChatRequestSchema)`, with `createChatTransport()` from `@guren/plugin-ai/client` in the page. A tool whose route declares `confirm` asks in the conversation; the page answers with `addToolApprovalResponse()` and `sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses`. An agent with `output` cannot stream.
- `make:ai-agent <Name> --chat` writes that controller, its routes and an Inertia page around the copied `resources/js/components/ai/AgentChat.tsx`; edit the copy rather than writing a second chat UI.
- The page imports `useChat()` from `@ai-sdk/react`, which `--chat` does not install: unless the app already depends on it, run `bun add @ai-sdk/react@^4` (the 4.x line pairs with `ai` 7).
- Reload: the page action passes `await agent.history(id) ?? []` and the id as props (`null` covers another user's or another agent's conversation), and the page gives both to `useChat({ id, messages })`.
- Background: `.queue(input)` needs `aiPlugin({ agents: [TicketDigest] })`, a queue binding and `bunx guren queue:work`; listen for `AgentResponded`. A run is attempted once. `.broadcast(input, channel)` streams the same run to a broadcast channel as `AGENT_CHUNK_EVENT`; make that channel private, since publishing is not authorized.

## Test it with the fake, first

```typescript
using ai = app.fakeAi()   // app = await TestApp.fromApp(realApp)
ai.respond(TicketDigest, [
  { toolCalls: [{ name: 'tickets_index', input: { status: 'open' } }], then: { output: { summary: 'One fire.' } } },
])
// drive the route or call the agent, then:
ai.assertPrompted(TicketDigest, (input) => input.includes('digest'))
expect(ai.calls(TicketDigest)[0]!.toolCalls[0]?.output).toBeDefined()   // the real route's answer
```

- Only the model is scripted. Tool calls hit the real routes, so the test proves scopes, policies and approvals are wired. Never stub the tools.
- An unscripted prompt fails the test when `ai` is disposed, naming the agent, even if the route turned the error into a 500.
- Mutation-check: bind the agent `as(null)` or drop the scope and confirm the test fails.

A passing fake test proves wiring, not answer quality. Do not claim an agent "works well" from fake tests alone, and never call a real provider from `bun test` or CI. Answer quality is measured by an eval: `defineEval()` in `tests/evals/<flow>.eval.ts` and `bunx guren ai:eval <flow>`, which calls the real model, costs money, and is never part of `guren check` or `guren gate`. Run it when asked, with `--dry-run` first.

Full guide: https://guren.dev/docs/guides/ai-agents. Routing reference: `__SKILLS_DIR__/guren-api/reference/routes-codegen.md`.
