---
paths:
  - "packages/plugin-ai/src/eval-run.ts"
  - "packages/cli/src/add-ai.ts"
  - "packages/cli/src/ai-agent-scan.ts"
  - "packages/cli/src/ai-agent-check.ts"
  - "packages/cli/src/ai-local-tools-audit.ts"
  - "packages/cli/src/plugin-calls.ts"
  - "packages/cli/src/agent-route-check.ts"
  - "packages/server/src/agent/derive.ts"
  - "packages/cli/src/agents-types.ts"
  - "packages/cli/src/tool-list.ts"
  - "packages/cli/src/make-ai-*.ts"
  - "packages/cli/src/ai-eval.ts"
  - "packages/cli/src/tool-*.ts"
  - "packages/cli/tests/ai-*.test.ts"
  - "packages/cli/tests/agents-*.test.ts"
  - "packages/cli/tests/agent-route-check.test.ts"
  - "packages/cli/tests/tool-*.test.ts"
---

# Agent routes, in-process agents, evals

## Commands

- `bunx guren tool:list`: Agent tools this app exposes (RFC 0016), then the MCP skills its endpoint would serve from the files on disk (RFC 0042 §1.6); --json for the raw derivation, skills under `skills`
- `bunx guren tool:inspect posts.store`: One tool's full derivation: input, output, authorization, annotations
- `bunx guren add ai --provider anthropic`: In-process AI agents (RFC 0029): config/ai.ts, the provider key in config/env.ts, aiPlugin(), bun add of the packages (--no-install prints it), and the ai_conversations/ai_messages tables + migration + database conversation store when db/schema.ts exists (--no-conversations skips)
- `bunx guren make:ai-agent SupportTriager --tools tickets_show --output --test`: In-process agent in app/Ai/Agents; --tools checked against the derived agent tools; --test scripts it with fakeAi(); --chat adds a streaming chat page, controller and routes (AgentChat copied into resources/js/components/ai). Not make:agent (RFC 0017's durable Workers agent)
- `bunx guren ai:eval support-triage --reps 2 --max-cost-usd 5`: Run one eval against the real model (RFC 0029 §10): tests/evals/<flow>.eval.ts, results under .claude/hillclimb/<flow>/<variant>/. Opt-in, never part of check or gate

## Files

- `packages/plugin-ai/src/eval-run.ts`: The eval runner (RFC 0029 §10), behind the `@guren/plugin-ai/eval` subpath and never imported by the plugin's root. What the framework owns is isolation, the real model call, and structured rows; the on-disk layout belongs to a reporter (`eval-reporter.ts` writes the `.claude/hillclimb/` one the claude-api harness reads). Cost is derived here rather than in a reporter, so every reporter sees the same number, and a provider with no `pricing` yields a row with no cost rather than a zero — the one difference that would make a variant look cheaper than it is. `guren ai:eval` resolves this module from the *app's* copy, so the `defineEval()` that wrote the definition and the `runEval()` that reads it are one installed package
- `packages/cli/src/add-ai.ts`: `guren add ai` (RFC 0029 §8): the per-provider `config/ai.ts` templates under `templates/scaffold/ai/<provider>/`, the key declaration, `aiPlugin()` wiring, and `bun add`. The `ai` and `@ai-sdk/*` ranges it installs are `@guren/cli`'s own devDependencies, the copies `typecheck:templates` checks those templates against; `ai` must equal `@guren/plugin-ai`'s dependency, which `tests/add-ai.test.ts` pins. The conversation tables are patched into `config/ai.ts` after the template rather than templated, so the provider templates need no schema companion; `tests/add-ai.test.ts` runs the store against the SQLite tables, since the two agree only by column property name
- `packages/cli/src/ai-agent-scan.ts`: AI agent: the one reading of in-process agents (RFC 0029 §8) — `Agent` subclasses of `@guren/plugin-ai` found through the package's export (named or namespace import) or through a superclass whose *import* resolves to a class already found — a same-named class from another package is not that parent, their own and inherited `static scopes`, `appTools()` / `appToolDefinitions()` names (a spread, variable or computed element is `unreadable`, never a partial list), and the local tools `tools()` returns beside its `appTools()` spread. `guren check` and `guren audit` both read it
- `packages/cli/src/ai-agent-check.ts`: AI agent: in-process agent checks (part of `guren check`) — names judged against `deriveAgentTools()` and `expandToolScopes()`, the same two functions `appTools()` calls at `as()`, so the check and the construction error cannot disagree. The audit-duplicate rule mirrors the runtime throw in `plugin-ai/src/plugin.ts`; approvals are not compared, since the two plugins never share a queue
- `packages/cli/src/ai-local-tools-audit.ts`: AI agent: `guren audit`'s local-tool listing (RFC 0029 §2.4) and its one advisory, a Model write on a table an agent route's action also uses. Tables come from `extractTableIdentifier` on the models the two bodies reference. Findings carry a line, so `// guren-audit-ignore` is their suppression
- `packages/cli/src/plugin-calls.ts`: The one reading of a first-party plugin factory call (`mcpPlugin({ … })`, `aiPlugin({ … })`) in app source: calls found through the package export's local aliases, each with the option keys it carries literally and whether an absent key is evidence. The approval-queue and audit-duplicate rules both read it
- `packages/cli/src/agent-route-check.ts`: AI agent: agent-route checks — the wiring rules for routes declaring `.agent()` metadata (RFC 0016): the tool name is legal and unique, a non-read-only tool is covered by *authorization* rather than merely authentication, and the schemas an agent reads exist. Reads registered definitions like route-contract-check, or `manifest.routes` (through `manifestRouteTargets()`) when `guren check` introspects, which it asks for once a route declares `.agent()`; a verdict read from a controller body carries `evidence: 'static'`. Content-activated: an app with no agent routes contributes nothing and never scans a controller (part of `guren check`)
- `packages/server/src/agent/derive.ts`: The one derivation of agent tools from route contracts (`deriveAgentTools`, RFC 0016). Runtime adapters and codegen both call it, so a generated manifest and a live server cannot advertise different schemas. Total by contract: a collision or an unnamed agent route is a warning plus a deterministic result, never a throw
- `packages/cli/src/agents-types.ts`: AI agent: the agent tool manifest (`.guren/agents.gen.ts`) plus the codegen-only enrichment a `resource` hint needs — `definitions()` carries class names, the payload type behind them exists only in the CLI's AST extraction
- `packages/cli/src/tool-list.ts`: AI agent: `tool:list` / `tool:inspect`, derived live from the route graph rather than read from the manifest
