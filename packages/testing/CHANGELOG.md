# @guren/testing

## 1.18.2

### Patch Changes

- 77c1f56: The `hono` peer range admits Hono 5 beside Hono 4.

## 1.18.1

### Patch Changes

- 952de74: Raise the `hono` floor to `^4.13.26`, the release that fixes GHSA-fchq-xxfc-3c5m (low). An installed app picks the fixed version up on its next `bun update`.

  It reaches an app served by `createLambdaHandler()` behind an Application Load Balancer. A `Host` header such as `x/admin#` changed the path the app routed on, so a path rule on the load balancer could be bypassed. Middleware ran for the changed path, so a route the app itself protects stayed protected. Such a host is now answered with 400. An app behind API Gateway was not affected.

## 1.18.0

### Minor Changes

- cd84c7e: Add `assertRows()` (RFC 0047 §1) on a response and on a `ConsoleResult`. `assertRows({ rows, has, missing })` reads rows from the same places as `assertOrdered()` (an Inertia prop, a path into the JSON body, or the printed lines) and fails unless a row matches `has` and none matches `missing`, where a pattern maps dot paths to JSON values compared without conversion. A prop or path holding an object is read as one row. It also fails when the rows could not have shown a violation (a `missing` on no rows, a paginated list with a further page) or could not be read (a row without a path of the pattern, a deferred prop, a body that is not JSON). The thrown message ends with a `guren:rows` line carrying the same facts as JSON.

### Patch Changes

- 795b07f: The agent harness's testing rule and reference now cover `assertRows()`: `has` and `missing` patterns read from the same rows as `assertOrdered()`, the rows a `missing` needs so it can fail, the three failure outcomes, and the `assertRows()` call `plan:verify` requires for each `expect.rows` entry of a plan behaviour. Run `bunx guren agent:sync` to take them. The `@guren/testing` README introduces the same API.
- 23f248c: The agent harness's testing rule and reference now cover `http.console()`, `assertExitCode()` and `assertOrdered()`: running a console command in a test, the three places an order is read from, and why the rows need a tie and an insertion order other than the expected one. Run `bunx guren agent:sync` to take them. The `@guren/testing` README introduces the same two APIs.

## 1.17.0

### Minor Changes

- 99bd891: `TestApp.fromApp(app, { prototypeFixtures: false })` turns the prototype fixture off for one TestApp (RFC 0040 §5). Each of its requests is marked, and a route still on the `prototype` handler runs its middleware and its params, query and body contract and then answers 501, so a test cannot pass on fixture data. The app loads the fixture on its first unmarked request rather than at boot (`Application.deferPrototypeFixture()`), and other TestApps of the same app keep the fixture in either order. The mark is honoured only under `GUREN_TESTING`, and `fromApp()` refuses the option on an app that cannot turn its fixture off. `fromApp(app, baseUrl)` still takes a base URL; the object form names it `baseUrl`.
- 58e658b: Add `TestApp.console()` and `assertOrdered()` (RFC 0046 §1, §2). `app.console(kernel, 'posts:scheduled', ...args)` runs a registered console command in process and returns a `ConsoleResult` with the exit code and what the command wrote to its output, `stdout` and `stderr` apart, one entry per line; the kernel's own output is put back afterwards, calls on one kernel run one at a time, and an unregistered name, `help` and `list` are rejected. `assertOrdered({ rows, by })` on a `ConsoleResult` (rows split from the printed lines) and on a response (an Inertia prop or a path into the JSON body) fails with the two rows that break the order, and also when the rows could not have shown a violation (fewer than two rows, or a key that decides no adjacent pair) or could not be read (a missing key, a `null`, mixed types, a wrong field count). The thrown message ends with a `guren:order` line carrying the same facts as JSON.

## 1.16.0

### Minor Changes

- 0248b8d: The surfaces that dispatch an agent tool without the invocation pipeline now honour `confirm` (RFC 0042 §2.5).

  - `guren tool:call` asks before it runs a `confirm` tool: in a terminal it shows the route's message and the arguments as the audit trail would record them, and anywhere nobody can be asked (a script, CI, `--json`) the call is refused unless `--confirm` is passed. `--preflight` never asks.
  - `app.agent().call()` in `@guren/testing` throws for a `confirm` tool unless the test passes `{ confirm: true }`, so a test no longer shows a call succeeding that every agent surface would ask about or refuse. A rehearsal (`{ preflight: true }`) is unaffected.
  - `.guren/agents.gen.ts` carries `confirm` for a tool that declares it.
  - `guren check` warns (`agent-route-confirm-webmcp`, advisory) on a route that declares `confirm` and `expose: { webMcp: true }`: the tool is kept off WebMCP either way.
  - `tool:list` shows `confirm` among a tool's flags, and `tool:inspect` on a `Confirm:` line.
  - The agent harness's `agent-interface` skill documents the field. Run `bunx guren agent:sync` to refresh an installed harness.

  `@guren/server` exports `readAgentConfirm()`, the one reading of the field that the derivation, the router and `guren check` share.

- 19b37cc: An in-process agent running in a conversation now asks the user about a `confirm` tool in that conversation (RFC 0043 §1). The route's rehearsal runs first. When it passes, the turn ends on an AI SDK tool approval request, which is stored in the conversation and shown by `useChat` as a tool part in the `approval-requested` state. This applies to a run bound to a user, whose class has no `output` schema, outside a queued run. The user answers on that conversation with `prompt()` or `stream()`, passing an `AgentAnswer` (`{ approval, approved, reason? }`) in place of a message, or an array of them when one step asked several questions. The approved call then runs for the arguments the model asked with. The answer and the approved calls' results are stored before the model is called again, so a model failure after the call ran leaves the answer spent. An answer is not claimed atomically, though: two deliveries of the same answer arriving together both run the call. The answer is checked against the stored conversation, so a client cannot forge one for a call nobody asked about. A chat whose page sends only messages shows the request without buttons until it sends an answer. `fakeAi()` records such a call with `input: ''` and the answers under `answer`.
- 7c66442: `TestApp` gains `fakeEvents()`, `fakeQueue()`, `fakeMail()`, `fakeNotifications()` and `fakeBroadcasts()` (RFC 0044 §4). Each binds a recording manager in place of the app's for one test (`using events = app.fakeEvents()`) and returns the fake with its assertions, so a test no longer wraps a fake in a manager by hand. `fakeNotifications()` and `fakeBroadcasts()` are new fakes: notifications are recorded with the channels `via()` names and whether they were queued, `shouldSend()` honoured; broadcasts are recorded under the name and channels a client subscribes to.

## 1.15.1

### Patch Changes

- be6d386: Raise the `hono` floor to `^4.13.16`, the release that fixes five advisories (GHSA-4m76-xfj5-7975, GHSA-h7mg-cq63-vhpq, GHSA-46wx-v44x-9hh2, GHSA-4h7h-rv7c-7m2v, GHSA-3gg2-335m-rxc6). An installed app picks the fixed version up on its next `bun update`.

  One of them reaches a Guren app: on earlier versions a request whose path holds an encoded line terminator (`/anything%0A`) that no route matches was answered by the 404 handler without the app's `*` middleware, so the response skipped the security headers and host authorization. No route handler ran on that path. The other four are in `app.mount()`, `csrf()`, `validator('form')` and the `css` helper, none of which the framework calls.

## 1.15.0

### Minor Changes

- a3a41f9: `TestApp` gains `head(path)`. A `HEAD` request (uptime monitors, link checkers) runs the GET route's action and drops the body, so a view counter or a last-seen stamp written there counted requests nobody saw, and a test had no way to send one short of calling `app.fetch()` by hand.

  The controllers guide and the agent harness's controller rule now say that a GET action also runs for `HEAD` and for an Inertia prefetch, and show the guard: `this.request.method === 'GET'` and no `Purpose: prefetch` header. The harness's review checklist asks for it, and the plan and impact scans read `http.head()` as a request to the GET route that answers it.

## 1.14.4

### Patch Changes

- 6bf5553: A chat page can now restore its messages after a reload. `ai.agent(Agent).as(user).history(id)` reads a stored conversation under the same owner and `agentName` checks as `continue()` and returns it as `useChat` messages, or `null` for an unknown id, another user's conversation and another agent's alike. Pass the result and the id in the page props and give them to `useChat({ id, messages })`; the next turn still sends only `{ conversation, message }`. `toUIMessages()` is the conversion on its own: one assistant message per turn with a `step-start` per model call, and each tool call as a `tool-<name>` part in its final state. `UIMessage` is re-exported from `@guren/plugin-ai` and `@guren/plugin-ai/client`.

  `BoundAgent` gains the `history()` member, so a hand-written `BoundAgent` must add it. `fakeAi()` in `@guren/testing` forwards it; an older `@guren/testing` paired with this release leaves `history()` off the agents it records.

  The harness's `ai-agent` skill says how a chat page restores its history.

- 557982b: Add `live()`, the server half of Inertia's live props (RFC 0037). `live(value, { on: new OrderUpdated(order.id) })` wraps any other prop input (`live(defer(…))`, `live(always(…))`) and the page object gains `liveProps`, the channel and event listeners Inertia 3.11 subscribes to: every live prop on a full visit, deferred ones included, and the props a partial reload resolves. A page with no live prop sends the payload it sent before. `live()` must be the outermost helper: `always(live(…))` and a deferred or lazy value that resolves to a live prop throw, and `this.inertia()` refuses them as prop inputs.

  `BroadcastManager.broadcastEvent(event)` sends a `BroadcastableEvent` on every channel `broadcastOn()` names, as `broadcastAs()`, else its `eventName`. `broadcastNameOf()` and `broadcastChannelsOf()` are that reading, which `live()` uses too, so a live prop listens for the name the event is sent under.

  `ResolvedInertiaProp` now resolves through `always()`, so `always(defer(() => 1))` and `always(() => 1)` are typed as `number`, and `InertiaPropInput` accepts them.

  `@guren/testing`'s controller module mock now exports `always`, `defer` and `live`, so a controller using them loads under the mock. `guren check`'s deferred-props warning sees a `defer()` inside `live()`.

  The client transport is not part of this release.

## 1.14.3

### Patch Changes

- 1cf1761: The `Controller` that `createGurenControllerModule()` returns merges the headers given to `inertia()` and `text()` case-insensitively, as `@guren/server`'s controller does, so a test of `this.text(csv, { headers: { 'content-type': 'text/csv' } })` sees the caller's type rather than two joined values.
- 1cf1761: `TestApp.actingAs()`, and `actingAs()` / `withSession()` on a `createTestClient()` request, accept a user or session holding any Unicode. The `X-Testing-User` and `X-Testing-Session` headers carried raw JSON, so a user named `浦田` made Bun throw `Header has invalid value` and a Latin-1 `é` reached the server mangled. Every character past ASCII is now written as a JSON `\uXXXX` escape. The header is still plain JSON, so this works against every `@guren/server` the package already supports.

## 1.14.2

### Patch Changes

- a676a0a: The Inertia initial-page element is written and read in one place, beside the engine: `initialPageElement()`, `INITIAL_PAGE_SELECTOR` and `readInitialPage()` in `@guren/server/internal/inertia-page`. `@guren/testing`'s controller mock writes its element through it, `readInertiaResponse()` and `guren browser:doctor` read through it instead of their own copies, and the doctor now reports a payload that is not JSON apart from a page that carries none. The browser-tests support template reads `window.__INERTIA_PAGE__`, which the page shell sets from the same element, and parses the element itself when a CSP kept the shell's inline script from running. A legacy `data-page` attribute now also decodes `&#39;` in `readInertiaResponse()`.

## 1.14.1

### Patch Changes

- e08047c: `createForceHttpsMiddleware()` no longer redirects an agent tool call. A tool call re-enters the app through `app.fetch` on the origin its caller reached: `http://` for an MCP endpoint behind a TLS-terminating proxy, and `http://localhost` for durable agents, `guren tool:call`, `TestApp.agent()` and in-process AI agents with no `APP_URL`. The middleware answered it with a 301, which the dispatcher reports as a successful result reading `HTTP 301 (Location: https://…)`, so in such an app every tool call returned that line instead of running.

  The middleware now lets through only the `Request` object `buildToolRequest()` built in this process, matched by object identity. A request off the wire, or a copy of a dispatched one, is still redirected whatever headers it sends, `X-Guren-Agent-Surface` included. `guren tool:call` and `TestApp.agent()` now dispatch that object instead of a copy, and `guren tool:call` fetches its CSRF token on `https://localhost/`, which force-https serves rather than redirects.

## 1.14.0

### Minor Changes

- 002d087: `fakeAi()` scripts evaluations. `respondEvaluations([{ ... }])` queues one answer set per future `evaluate()` (or evaluation through `ai.evaluationModel()`), a value per question: a string is a `choice` at probability 1, a number a `boolean`'s probability or a `score`'s position, and a full AI SDK answer passes through. Each value is checked against the questions when consumed, so a choice outside the options, a score past the last level or a probability outside 0 to 1 fails the call and the dispose; the fake cannot answer what the real model could not. `evaluationCalls()`, `assertEvaluated(predicate?)` and `assertNeverEvaluated()` read the calls. The fake also refuses a prompt on a provider that configures no `model`, as the real manager now does, and `FakeAiEvaluation`, `FakeAiEvaluationAnswer`, `FakeAiEvaluationCall` and the embed and image call types are exported from the package root. Needs `@guren/plugin-ai` with `AiManager.evaluationModel()` and `ai` `^7.0.106`.
- 002d087: The controller mock resolves Inertia props through the runtime's own rule: a partial reload narrows the props to what the request's headers select, a deferred prop is announced under `deferredProps` on the initial visit and resolved on the follow-up, and a lazy (function) prop runs only when it is sent. `createGurenControllerModule().Controller.inertia()` now returns a promise, as the runtime's does; `InertiaPayload` gains the optional `deferredProps` field.

## 1.13.0

### Minor Changes

- 1cfe6a0: `app.fakeAi()` forwards `broadcast()`. The worker's streamed run is recorded, tool calls included.
- 43f80e6: `fakeAi()` scripts embeddings and images (RFC 0029 Part 3):
  `respondEmbeddings()` takes a queue drawn one vector per value, or a function
  answering every value; `respondImages()` takes one entry per `image()` call.
  `embedCalls()` / `imageCalls()` read them back, and `assertEmbedded`,
  `assertNeverEmbedded`, `assertGeneratedImage` and `assertNeverGeneratedImage`
  mirror the prompt assertions. An unscripted call fails the call and the
  disposal, as an unscripted prompt does. The `@guren/plugin-ai` optional peer
  floor stays as it is: `imageModel()` is type-only, and the fake is loaded by
  dynamic import, so an older plugin fails at `fakeAi()` with the name it is
  missing rather than at install.
- 731d296: `app.fakeAi()` forwards `queue()`. The prompt is recorded when the worker runs it, not when it is queued.

### Patch Changes

- b280d7e: Add an npm `description` and `keywords` to every package. Thirteen of the sixteen packages published with neither, so their npm pages and search results showed no summary. The wording states the runtime story once: develop on Bun, deploy to Bun, AWS Lambda (Node.js), Vercel or Cloudflare Workers.
- a461482: Add a README, rendered on the package's npm page: what the package is, how to install it, one usage example, and its subpath exports.

## 1.12.0

### Minor Changes

- d6e8b00: `app.fakeAi()` records prompts made through an agent's `continue(id)`, and its `conversations()` returns the store `config/ai.ts` configures, so a test can script a multi-turn conversation and read back what was stored.

  The optional `@guren/plugin-ai` peer now starts at `>=0.1.0`, the first release that exports `bindAgent`. `continue()` and `conversations()` need the `@guren/plugin-ai` release that ships conversations.

- 180194e: `app.fakeAi()` scripts `stream()` as well as `prompt()`. A streamed call is recorded on entry, and its `toolCalls` fill in as the response body is read.

## 1.11.0

### Minor Changes

- 218db73: Declare the environment once and validate it at boot (RFC 0027 Part 0). `defineEnv({ APP_KEY: Env.string().secret(), SMTP_PORT: Env.port().default(587) })` builds a schema from `Env.string`, `url`, `number`, `port`, `boolean`, `enum` and `custom` (a synchronous Standard Schema), each with `.optional()`, `.default()`, `.allowEmpty()`, `.secret()`, `.describe()` and `.requiredInProduction()`. A blank `FOO=` counts as unset, so `.default()` applies to it, and numbers, ports and booleans are coerced by the builder.

  `createApp({ env })` validates the schema at the start of `boot()`, before any provider registers, and binds the result as `env`. A failure throws one `EnvValidationError` listing every problem, with secret values redacted; under `GUREN_INTROSPECT=1` the problems are logged instead. Values are read from the `env.source` binding first and `process.env` second: `@guren/plugin-cloudflare` binds the entrypoint's env there before boot, since wrangler `vars` are not guaranteed to reach `process.env`, and `TestApp.create({ env, envSource })` binds a test's overrides. `env.parse(source, { mode })` runs the same validation outside an application. `NODE_ENV` and `GUREN_*` cannot be declared (`isRawEnvKey()`), because production gates only fold at bundle time as the literal `process.env.NODE_ENV` read.

  `createApp({ inertia: { share } })` registers shared Inertia props scoped to that application's container.

- dcb81a7: `contractInput({ route, params, query, body })` seeds what `Controller.validated()` reads, for a controller unit test built with `createControllerContext()`. The controller module mock implements `validated()` over the same seeded record.
- 1e7943e: `app.fakeAi()` scripts in-process AI agents in tests (RFC 0029 §7). It replaces the app's `ai` binding for the `using` scope. Each agent's model answers from `respond()`, and its tools still run through `appTools()` and the invocation pipeline.

  ```ts
  using ai = app.fakeAi()
  ai.respond(SupportTriager, [
    { toolCalls: [{ name: 'tickets_show', input: { id: 4812 } }], then: { output: { priority: 2 } } },
  ])

  await app.post('/tickets/4812/triage').assertRedirect('/tickets/4812')

  ai.assertPrompted(SupportTriager, (input) => input.includes('#4812'))
  ai.assertNeverPrompted(ReviewAgent)
  ai.calls(SupportTriager)[0].toolCalls   // [{ name, input, output }]
  ```

  - A response is a string, `{ text }`, `{ output }`, or `{ toolCalls, then }`. Each prompt consumes one response.
  - A prompt with nothing scripted throws, naming the agent. Disposing the fake throws again, so the test still fails when a route turned that error into a 500. Disposing also fails when an agent's `stopWhen` ended the loop before it reached the scripted answer.
  - `assertNotPrompted(Agent, predicate)` fails on a matching prompt, and `assertNeverPrompted(Agent)` fails on any prompt.
  - Works on `TestApp.fromApp(app)`. `@guren/plugin-ai` and `ai` are optional peers of `@guren/testing`, loaded only for an app that binds `ai`.
  - `@guren/plugin-ai` exports `bindAgent`, which the fake uses to construct agents the way `AiManager.agent().as()` does.

- 312fc5e: The `Controller` that `createControllerModuleMock()` installs now extends the framework's own `Controller` instead of re-implementing its helpers, so a mocked controller test runs the request, validation and response code production runs. It overrides only what needs a booted application: `inertia()` still renders without shared props, a root document or an asset manifest, and `make()` still resolves from the context's `var.container`.

  Helpers the copy lacked are now present: `accepted()`, `only()`, `except()`, `has()`, `query()`, `authorize()`, `can()`, `locale`, `t()`, `tc()` and `model()`.

  Behavior that changes, each toward what the runtime already does:

  - `redirect()` sends the `headers` option. The copy dropped it.
  - A schema failure whose error carries no `issues` throws a `TypeError`, as in production. The copy answered 422.
  - `this.auth` throws when no auth context is set, and cannot be assigned, because it is a getter. Stub it with `Object.defineProperty(controller, 'auth', { value: stub })`; `controller.auth = stub` and `Object.assign(controller, { auth: stub })` now throw.
  - `inertia()` returns a promise, sends the `headers` option, sets `Vary: Accept`, and picks JSON the way the runtime does: any `X-Inertia` header, or an `Accept` that asks for JSON without `text/html`. `Accept: text/html, application/json` now renders HTML, and `createGurenControllerModule()`'s `inertia()` follows the same rule.
  - A `gate` or `i18n` passed in `createControllerContext()`'s context values is now what `authorize()`, `can()`, `t()` and `locale` resolve.

  The mock-only members are gone: `parsedBody`, `rawBody`, `multipartBody`, `readMultipart()`, `getBody()`, `getRawBody()`, `runValidation()`, `runValidationSafe()` and the public `context` field. The runtime keeps its parsed body privately under the same names, so they cannot remain on a subclass. `ctx`, `request`, `json()`, `validateBody()` and the other helpers are `protected`, as on the runtime class; call them from an action on your controller subclass rather than on the instance. Tests that only call `setContext()` and an action need no change.

  `createControllerContext()` changes to match a live request: `req.param()` answers `{}` rather than `undefined` when a test sets no parameters, `req.json()` and `req.parseBody()` read through one `HonoRequest` so a body read twice in an action hits Hono's cache, and `var` exposes the context values alongside `container`. On the `ControllerContext` type, `req.queries`, `req.param`, `req.json` and `req.parseBody` are now required, because the runtime helpers call them; a context built by hand rather than by `createControllerContext()` has to supply them.

  The runtime class is reached through the internal `@guren/server/internal/testing` subpath, which now exports `Controller`.

- fd57b6d: `createControllerModuleMock()` now installs the framework's own `Resource`, `JsonResource`, `collect`, `ValidationException`, `AuthenticationException`, `ServiceProvider`, `defineModule`, `definePlugin` and `formatValidationErrors` instead of hand-written copies.

  The copies had drifted from the runtime, so a mocked controller test could pass on behavior production does not have:

  - `validateParams()` failed with status **400** under the mock; the runtime answers **422**. A test asserting `statusCode: 400` for an invalid route parameter now fails and should expect 422.
  - `validateBody()` / `validateQuery()` / `validateParams()` keyed a root-level issue (empty path) `message` where the runtime keys it `''`, and they and their `*Safe()` variants added a `message` entry to an issue-less failure, which the runtime does not.
  - The exceptions did not extend `HttpException`, so `toResponse()`, `toJSON()`, `getFieldErrors()`, `guard`, `redirectTo` and `withRedirect()` were missing.
  - `Resource` lacked `whenOr()`, `whenNotNull()` and `merge()`.
  - `formatValidationErrors()` joined the whole issue path and had no fallback; the runtime keys by the first path segment and answers `{ message }` when nothing matched.
  - `Controller.apiToken()` threw a plain `Error` where the runtime throws `AuthenticationException`.
  - `ServiceProvider` had a concrete `boot()`, a public `container`, and no `deferred` / `provides`; `defineModule()` dropped `commands`.

  The mock reads them through the new internal `@guren/server/internal/testing` subpath, because suites install the mock as `@guren/server` itself. The classes are the ones `@guren/core` exports, so `instanceof` agrees with the framework.

## 1.10.1

### Patch Changes

- 292c0e5: `TestApp.create()` claims its application as the ambient one (RFC 0023 §3).
  Without that, the second `TestApp` of a run read as a rival live application
  and the next ambient helper in the suite under test warned about an ambiguous
  default, though only one app was ever under test.

## 1.10.0

### Minor Changes

- f8dca72: **Clear the open dependency advisories** — `bun run audit:deps` went red on `main` when nine advisories were published upstream against installed versions of hono, js-yaml, nodemailer, sharp and vitest. The audit runs ahead of the test step in CI, so every branch was blocked, not just failing.

  `hono` moves to the fixed 4.13.7 and `nodemailer` to 9.1.1, both as declared floors on the packages that ship them, so an installed app gets the fixed minimum rather than only this repo's lockfile. `js-yaml` (4.3.2) and `sharp` (0.35.4) reach the monorepo only through `@changesets/parse` and `miniflare`, the latter on an exact pin, so they are pinned in the root `overrides` block beside the entries already there.

  `vitest` needed the fixed 4.1.11, a major from the 3.2.x the workspace was on. `@guren/testing` declares it as an _optional_ peer, so that range widens to `^3.2.6 || ^4.1.11` rather than dropping vitest 3 consumers — the union form the neighbouring `react` and `@testing-library/react` peers already use.

### Patch Changes

- 05dbba3: Admit vitest 5 in the optional `vitest` peer range. `@guren/testing/vitest` runs unchanged on 5.0: the hooks it wires (`beforeEach`/`afterEach`, `vi.doMock`) kept their contract, and the suites of the reference apps pass on it.

## 1.9.0

### Minor Changes

- cfef2ad: Diagnose a swapped `PasswordHasher.verify()` call, and stop the built-in defaults from being Bun-only.

  `verify(hashed, plain)` takes two same-typed strings in the inverse order of both the `Bun.password.verify(plain, hashed)` that `ScryptHasher` delegates to and this package's own `verifyPassword(plain, hashed)`, so a swapped call is a type-correct program that no compiler can reject. It surfaced as an opaque `UnsupportedAlgorithm` (or `Invalid password hash format.`) at runtime, naming neither the parameter nor the order — a 500 on every login. `ScryptHasher` and `NodeHasher` now throw a `TypeError` that says so.

  The check is deliberately **two-sided**: it fires only when the second argument looks like a hash _and_ the first does not. A one-sided "the first argument must look like a hash" precondition would misdiagnose a legitimate non-hash credential column — `passwordHash: 'oauth:...'`, the sentinel this repo documents for OAuth-only accounts — as a caller mistake; those keep falling through to the implementation and are rejected as before. Neither argument appears in the message, because one of them is a plaintext password and this throw is reached on a live login attempt.

  **`AuthenticatableModel`, `ModelUserProvider`, and `AuthManager.useModel()` now default to `DefaultHasher` rather than `ScryptHasher`.** On Bun that is the same hasher and the same hash format. Off Bun it is the difference between working and not: `ScryptHasher` calls `Bun.password` unconditionally, so a model with a plain `password` field threw on `create()` under Node — the runtime the Lambda guide tells you to deploy to, and the runtime an app's own Vitest suite runs on. `DefaultHasher` also forwards `needsRehash()` now, so `Hash` is genuinely a drop-in for the runtime-specific hashers rather than silently dropping that member.

  `@guren/testing`'s `configureInertiaVitest({ stubBun: true })` now installs a **working** `Bun.password` built on `node:crypto` scrypt, in the `$scrypt$` format `verifyPassword()` can read back, instead of stubs that throw. A stub that throws forces every app test touching a password into hand-writing its own hasher double, and a hand-written double is a copy of a contract that no type constrains — which is exactly how the swapped call above shipped with a green suite, its double having encoded the same inversion. The fake throws on a hash it cannot parse, as `Bun.password.verify` does, so a swapped call fails in a test the way it fails in production rather than looking like a wrong password.

  **Security: a malformed `$scrypt$` hash authenticated every password.** `verifyPassword()` derived a key of `expectedHash.length` bytes and compared it with `timingSafeEqual` — for a hash whose digest decodes to zero bytes, that is two empty buffers, which compare equal. A truncated column, a partial write, or a digest that is not valid base64 all reach that shape, and `NodeHasher` is the delegate the runtime-detecting default now uses off Bun. The decoded salt and digest must be non-empty and the cost parameters positive integers; anything else is `Invalid password hash format.` as it always should have been.

  `configureInertiaVitest`'s `Bun.password` stand-in delegates to `hashPassword`/`verifyPassword` rather than reimplementing scrypt, so the format, the parameter parsing, and that rejection are the same code the application runs and cannot drift from it.

- 202cd67: Stop `@guren/testing`'s controller mock keeping its own copy of the query-reading rules.

  Follows the split the request-body change made: the rule is shared, the adapter stays local. Two restatements of runtime behavior are gone from `packages/testing/src/controller.ts`.

  `flattenContextQueries()` was a line-for-line copy of the runtime's `flattenRequestQueries()` — same loop, same `values.length === 1 ? values[0] : values`. It now calls that function, reached through `@guren/server/internal/request`. To make it reachable, `flattenRequestQueries()` takes a structural parameter naming the one member it reads (`RequestQueryContext`) instead of a whole Hono `Context`. Narrowing a parameter accepts strictly more callers, so every existing caller passes a real `Context` unchanged. It is spelled as the call shape rather than as `Pick<HonoRequest, 'queries'>`, because `HonoRequest.queries` is overloaded and a `Pick` keeps both signatures, which the plain `() => Record<string, string[]>` on `ControllerContext` cannot satisfy.

  `groupSearchParams()` restated `HonoRequest.queries()`; both of its call sites now use `HonoRequest` itself, and it is deleted.

  **`queries?()` stays optional on `ControllerContext`, and an override supplied there is still honored.** The published type is consumed by application test suites, and the fallback for a context lacking one is load bearing — it re-derives the grouping from the required `req.url` and must never fall back to `query()`, which is single-valued by construction. So the adapter keeps that branch: a context that carries `queries()` hands it to the shared rule, one that does not is re-derived through a `HonoRequest`. Building the `HonoRequest` unconditionally from `req.url` would have read past the override silently.

  The adapter invokes an override as a _method_ on `ctx.req` rather than handing the shared rule a bare function reference. `queries?: () => Record<string, string[]>` is satisfied by a method as readily as by an arrow, so an override may read `this.url`; rebinding it onto a fresh object would silently give it the wrong receiver.

  This also fixes a real divergence, not just duplication. The mock's no-arg `ctx.req.query()` built its record by assignment (`first[name] ??= value`), so a `__proto__` query key hit `Object.prototype`'s inherited setter and vanished: `?__proto__=x` read as absent in a controller test and as a value in production. Hono builds a null-prototype object, which has no setter to hit, and `query()` now delegates to it. This is the same footgun the mock's form-body collection was fixed for earlier.

  Sharing the rule also exposed a `__proto__` bug in the runtime's own flattener, released separately below.

  One deliberate behavior change to note: `createControllerContext()`'s no-arg `query()` and `queries()` now return **null-prototype** objects, because that is what Hono returns and they now delegate to it. `Record<string, string[]>` promises no prototype, and a real controller's `ctx.req` has always behaved this way, so this brings the mock into line with production rather than away from it — but a test calling `ctx.req.queries().hasOwnProperty(...)` on the result would need `Object.hasOwn(...)` instead, exactly as it would against a live request.

  `packages/testing/tests/controller.test.ts` keeps pinning the parity by running one URL through the mock and through a real `Application.fetch()`, covering the repeated key, the single occurrence, and the no-`queries()` fallback, with new cases for the `__proto__` key on the raw surfaces and through `validateQuery()`.

- 0076c39: Stop `@guren/testing`'s controller mock keeping its own copy of the multipart upload read.

  This is the follow-up the body-parser change filed. That one moved `validateBody()` and the field helpers onto the runtime's parser and left exactly one restatement behind: `file()` and `files()` do not go through the body parser, so the mock still gated on Hono's media-type rule and then read the body with `Request.formData()`.

  `Controller.parseUploads()`'s body moves to `parseRequestUploads(ctx)` in `packages/server/src/http/request.ts`, re-exported from the internal `@guren/server/internal/request` subpath beside `parseRequestBody`. `Controller.file()` / `files()` call it, and the mock calls it through the same `HonoRequest` adapter the body parser already uses — so the mock's `isMultipartBody` and `readMultipartBody` are gone, and the adapter is now the whole of what stays local.

  It is a second function rather than a second caller of `parseRequestBody`, deliberately: uploads parse with `{ all: true }`, so a field repeated in the body stays an array and `files()` sees every part. The body parser flattens that same field to its first value, so routing uploads through it would silently reduce `files()` to one file per `<input multiple>` — a loss no malformed-body test can see.

  **The divergence this closes, and where it is visible.** The mock answered `null` from `file()` for a `Content-Type: MULTIPART/FORM-DATA` body the runtime delivers the file for. The gate was not the cause: it lowercases like Hono does. `Request.formData()` was — the gate passed and the read then threw.

  Where that throws is host-dependent, and the ground moved under this change while it was open. Measured: **Bun 1.3.14 rejects the header, Bun 1.4.0 accepts it, Node always accepted it** — the 1.4.0 trial lane caught this by failing a hard assertion that the host refuses, on the same CI run where 1.3.14 was green. So the concrete symptom is confined to Bun 1.3.x, which is the version every workflow currently pins; on the other two the mock and the runtime already agreed by accident.

  That narrows the bug, not the argument. The defect was never "Bun is case-sensitive" — it was that the mock decided the media type somewhere Hono does not, so its answer tracked whatever the host happened to do. Deciding it in one place is what makes the two agree on every runtime, including ones whose `formData()` has not been written yet. Nothing gates now, on either side, because Hono decides the media type inside `parseBody()`.

  **`readMultipart()` changes shape, and this is the deliberate part.** It is public only because TS4094 forbids private members on the exported anonymous class type the mock factory returns, but it appears in the published `packages/testing/dist/index.d.ts`, so the change is stated here rather than left to ride. Two things change together:

  - Its return type goes from `Promise<FormData | null>` to `Promise<Record<string, string | File | (string | File)[]>>` — the runtime's `{ all: true }` record. The `multipartBody` memo beside it follows.
  - `null` is gone. A non-multipart body now reads back as its parsed fields rather than as `null`, because the runtime has no media-type gate to answer `null` from.

  `file()` and `files()` are unaffected when they read through `readMultipart()` themselves: a urlencoded field arrives as a string and fails their `instanceof File` test exactly as an absent field does. Two other cases are affected and are worth naming rather than rounding off. `multipartBody`, the memo beside it, is public for the same TS4094 reason and changes type with it. And a subclass that _overrides_ `readMultipart()` to return a `FormData` — legal against the old declared type — now feeds that object into record indexing, so `file()` and `files()` would read `undefined` off it rather than calling `getAll`. Nothing in this repository does either, but "only direct callers of `readMultipart()`" would have been too narrow.

  One knock-on lands on the published surface: both members are typed as `RequestUploads`, so `packages/testing/dist/index.d.ts` now opens with `import { RequestUploads } from "@guren/server/internal/request"` — a _type_-level dependency on that subpath, where the previous release only reached it at runtime. Naming the runtime's type rather than respelling its shape is the point.

  It does **not** turn the version floor into a compile-time check, which is the tempting thing to claim and is wrong. `skipLibCheck: true` suppresses the `TS2307` that an unresolvable import inside a dependency's `.d.ts` would otherwise raise, and it is on both in this repository's root `tsconfig.json` and in the `create-guren-app` default template — so the consumers most likely to hit this are exactly the ones who would not see it. Measured against `tsc` directly rather than reasoned from the flag's name. A consumer on too old a `@guren/server` therefore still fails the way the previous release did: at runtime, on first import. The release step below is what prevents it, and nothing else does.

  The precedent here is the opposite of the one set when the mock's `parsedBody` box was reverted to keep the published shape. That break was avoidable — the mock clones the request, so re-parsing cost nothing and the memo could stay as it was. This one is not: `FormData | null` _is_ the second implementation. Keeping it would mean converting the runtime's record back into a `FormData`, which reintroduces the copy this removes. `createControllerModuleMock()`'s members are Experimental by the decision tree in `contributing/api-stability.md` — exported from the package index, not from `@guren/core`, with no stability annotation on the package — which is what allows a minor here.

  `packages/testing/tests/controller.test.ts` gains an upload table beside the body one, running `file()` and `files()` through a real `Application.fetch()` controller and a mocked one on the same request: a single upload, an uppercase media type, a repeated file field, a repeated `field[]`, a leading empty upload, a multipart text field, a urlencoded body, and a body with no boundary. Both sides must answer the same names.

  What that table can and cannot do is worth stating, because it was measured rather than assumed. Dropping `{ all: true }` turns two rows red, which is the guard it is really carrying. But run against the exact pre-change mock, **every row passes** — including the uppercase one, because vitest runs that suite on Node, which accepts the header. The uppercase assertion therefore lives in `packages/server/tests/http/request.test.ts`, under `bun run test:bun`.

  That test asserts `parseRequestUploads` answers with the file and says nothing about what the host's `formData()` would do — deliberately, and the second version of it. The first pinned the host's refusal as a premise, which is exactly the assertion Bun 1.4.0 broke. Adding a media-type gate to `parseRequestUploads` still turns it red on every runtime, which is the property worth holding; the host's own answer is recorded in the comment as context that has already changed once.

  Two further cases sit after the table and cover the delegation itself, which comparing `file()` / `files()` cannot: they read `readMultipart()` directly and assert it answers the runtime's record rather than a `FormData`, and that a urlencoded body reads back as its fields rather than as the `null` the gate used to short-circuit to. Both go red against the pre-change mock on any runtime, so reverting the mock to `Request.formData()` is a test failure rather than a silent one.

  `@guren/server` gains one function on the existing internal subpath — no behavior change, and nothing new on the package root. The subpath carries no stability guarantee, by the same rules that put `parseRequestBody` on it.

  **Release step:** the same one the change that added the subpath carried, and it comes due again. v2.14.0 already raised `@guren/testing`'s `@guren/server` peer to `>=2.14.0`, which is the release that first carried `internal/request` — but this change puts a _new_ export on that subpath, so the floor has to move again to whatever version publishes `parseRequestUploads`. Raise it in the release pull request beside the generated version bumps; it cannot be raised earlier, because `audit:plugin-compat` requires every `@guren/*` range to admit the version the workspace currently publishes. Skipping it leaves `>=2.14.0` claiming a compatibility this package does not have: `@guren/testing` upgraded alone against a pinned `@guren/server` 2.14.0 resolves the subpath and then fails on the missing export.

## 1.8.0

### Minor Changes

- ec10be6: Route contracts and `validateBody()` accept non-object request bodies.

  A body that parsed to anything other than a plain object was replaced with `{}` before validation ever saw it, so a route declaring `body: z.array(z.number())` or `body: z.string()` could not receive its payload — every request 422'd against an empty object, whatever the client sent. This affected every HTTP caller, not one dispatch path.

  The parse step now has two shapes, and the caller picks by what it does with the result:

  - `parseRequestBody()` (internal) returns the parsed value as sent — an array stays an array, a string stays a string — and is what feeds a route contract's `body`, `Controller.validateBody()` / `validateBodySafe()`, and the `validateRequest()` / `validateRequestWith()` middleware. The schema decides the shape.
  - `parseRequestPayload()` (unchanged, still exported) is the record view, for callers that read the body field by field: `Controller.input()` / `only()` / `except()` / `has()`, `FormRequest` rules, and broadcast channel authorization. A non-object body reads as `{}` there, exactly as before, because there is no field to read on one.

  Two behaviors are deliberately preserved. A malformed or empty JSON body still parses to `{}`, so an all-optional object schema keeps passing on an empty POST — the cost is that a non-object schema sees that `{}` and returns 422 rather than receiving nothing. And form submissions still normalize to a record, since they have no non-object shape to keep. (A form body that fails to parse at all is unchanged and still separate: `Controller` catches it and validates `{}`, while a route contract or `validateRequest()` lets it surface as a 500.)

  `@guren/testing`'s controller mock gains the same split. Its `parseRequestPayload` now narrows exactly as the runtime's does, and the mock `Controller` gains `getRawBody()`, which validation reads instead. Previously the mock narrowed nowhere, so a mocked controller and a real one disagreed on every non-object body — a test written against the mock could pass on code the runtime would 422. Two divergences on the same path close with it: a JSON body of literal `null` is no longer coalesced to `{}` before validation, and a body the parser rejects falls back to `{}` as the real `Controller` does rather than throwing out of `validateBody()`.

  The change to the mock is additive — `getRawBody()` is the only new member on the exported class type, and `parsedBody` keeps both its declared shape and its role as the record-view memo.

- a259c3b: Add `guren tool:call` and `TestApp.agent()` for invoking agent tools (RFC 0016 §6)

  `guren tool:call <name> --input '{"title":"x"}'` boots the application and
  invokes one agent tool through the framework's own dispatch contract — the same
  derivation, request building and response mapping an MCP client's call goes
  through, so there is no CLI-only code path to drift. Its tools come from the
  booted app's route graph rather than a routes file, so a tool it can name is a
  tool it can reach. `--as user:42` authenticates the call (development only: it
  sets `GUREN_TESTING=1` for the process, and says so), `--preflight` asks for a
  verdict instead of an execution, and `--json` emits a machine-readable result.
  A call that comes back as an error result exits non-zero.

  `@guren/testing` gains `app.agent()`: `call(name, input, { as, preflight })`
  returns a result carrying `assertOk`, `assertStatus`, `assertDenied` and
  `assertStructured<T>()`, chainable on the pending call like every other
  `TestApp` request, plus `tools()` for the derived catalog. Calls inherit the
  app's standing headers, so `(await app.withCsrf()).agent()` composes.
  `TestApp.fromFetch()` and `fromWorkers()` carry no route graph and say which
  constructor to use instead of reporting an empty tool list.

- 89aa23f: Stop `@guren/testing`'s controller mock keeping its own copy of the request-body parser.

  The mock reimplemented the runtime's rules for reading a body, and the copy drifted from the original repeatedly. Every one of these was a separate fix to the copy, each landing after a mocked controller test had already passed on behavior the runtime does not have: an uppercase media type, a `;`-parameterized one, a repeated `field[]`, a `__proto__` field, and a body no parser can decode.

  Those fixes stand; this removes what made them necessary. The mock now reads the runtime's parser through the new `@guren/server/internal/request` subpath, wrapping its `Request` in a `HonoRequest` so the parser finds the three members it reads — `header()`, `json()`, `parseBody()` — from the same class a live request supplies. The media-type decision inside `parseBody()` is then Hono's own rather than a restatement of it, and the repeated-field collapse, the `{}` fallback and the record view (`asRecord`, behind `parseRequestPayload`) are single copies shared with the runtime. Only the adapter stays local, because the runtime is handed a Hono context and the mock holds a `Request`.

  Sharing the parser closed one divergence the earlier fixes could not reach, because it is not about _what_ a body parses to. The runtime boxes its parse, so two `validateBody()` calls in one action are handed the same object; the mock re-parsed and handed out two, and a schema that mutates what it validates then saw a different body on its second read. The mock now memoizes the raw body as the runtime does, in a new `rawBody` box beside the existing `parsedBody` record memo — additive, and `parsedBody` keeps both its declared shape and its role. Apart from that, behavior is unchanged: the copies had already been brought into agreement, so the rest is the structural half.

  One restatement remains, and its previous justification was wrong. `Controller.file()` / `files()` do **not** gate the multipart read on the media type — the runtime's `parseUploads()` is `ctx.req.parseBody({ all: true })` in a try/catch, with Hono deciding the media type inside. The mock gates because it reads uploads through `Request.formData()`, which is case-sensitive where Hono lowercases first, so dropping the gate without also moving off `formData()` would reintroduce the uppercase-multipart divergence rather than fix it. Sharing the runtime's upload read is the actual fix and is filed separately, because it changes the published type of the public `readMultipart()`.

  `parseRequestBody()` also stops declaring a full Hono `Context` it never reads. It now takes a structural `RequestBodyContext` — `header`, `json`, and an optional `parseBody` — which is what the mock adapts to without a cast, and which makes the existing `typeof ctx.req.parseBody === 'function'` guard meaningful instead of looking dead against a type that always has one. Narrowing a parameter accepts strictly more callers, so `Router`, `Controller`, the validation middleware, `FormRequest` and `BroadcastManager` are untouched.

  `packages/testing/tests/controller.test.ts` gains a parity table running json, urlencoded, multipart, unsupported and absent content types — plus uppercase and `;`-parameterized ones, repeated fields, and a body that must reach validation unnarrowed — through a real `Application.fetch()` controller and a mocked one, requiring the same answer from both. It complements the per-divergence tests already there by covering the space rather than the known cases, and it guards the runtime as well as the mock: each row asserts the runtime's answer first, so a change to `parseRequestBody` surfaces here instead of in a mock that silently followed it. A separate case pins the parse memo by object identity, which is the only probe that separates one parse from two. Note where it runs — `@guren/testing`'s suite is not part of `bun run test`, so `bun run test:testing` is the gate that speaks for this parity.

  Two runtime behaviors the table pins deserve naming, since both look like bugs and neither changed here: `Content-Type: APPLICATION/JSON` is **not** read as JSON, and `text/plain; profile=application/json` **is**. The runtime's JSON branch is a case-sensitive substring test on the raw header, the one part of the decision Hono does not normalize.

  `@guren/server` gains only that subpath — no behavior change, and nothing new on the package root. It is internal by the rules in `contributing/api-stability.md`: reachable only through a deep import under `internal/`, carrying no stability guarantee, and existing so the two packages cannot drift apart, exactly as `@guren/server/support/expiry` and `@guren/server/internal/route-path` do.

  **Upgrade note:** this package's required `@guren/server` peer moves from `>=2.2.0` to `>=2.14.0`, the first release carrying the subpath. Upgrade the two together — an install that pins an older `@guren/server` and takes this version of `@guren/testing` alone cannot resolve the deep import.

### Patch Changes

- 0c7d28e: Match the runtime's `Content-Type` rule in the controller mock's body parsing.

  The mock gated its form branches on a case-sensitive `contentType.includes(...)` substring test, while the runtime reaches form bodies through `ctx.req.parseBody()`, which compares the media type — `Content-Type` up to the first `;`, trimmed and lowercased — with `===`. The substring test diverged in both directions: `Application/X-WWW-Form-Urlencoded` and `Multipart/Form-Data; boundary=…` were ignored by the mock and parsed by the runtime, and `application/x-www-form-urlencoded-evil` was parsed by the mock and ignored by the runtime. Either way a controller test could pass on behavior production does not have. The same gate sits in front of `file()`/`files()`, so a mixed-case multipart upload read as `null` in the mock while the runtime delivered the file.

  Both gates now apply the media-type rule. The JSON branch deliberately keeps its case-sensitive `includes('application/json')`: the runtime reaches `ctx.req.json()` through exactly that test, so `application/json-evil` is read as JSON and `Application/JSON` is not, in the mock and the runtime alike. All three are now pinned by tests that run one request through the mock and through a real `Application.fetch()` controller and assert both the agreement and the concrete value, alongside tests that pin where a malformed body is swallowed.

- 58cadd2: Fix the controller mock reading repeated form fields differently from the runtime.

  `createGurenControllerModule()`'s `parseRequestPayload` built urlencoded bodies with `Object.fromEntries(new URLSearchParams(text))` and multipart bodies with `formData.forEach((value, key) => { result[key] = value })`. Both keep the **last** value of a repeated field, so for `tags[]=core&tags[]=framework` the mock's `this.input('tags[]')` returned `"framework"` while the runtime returned `"core"` — a controller test could pass on behavior production does not have.

  The rule the mock now mirrors is Hono's, not a blanket "first value wins". `parseBody()` collects every value only for a `[]`-suffixed key (its `shouldParseAllValues`), and the runtime's `parseRequestPayload` then flattens the result with `Array.isArray(v) ? v[0] : v`. So the observable contract is: a `[]`-suffixed key keeps the **first** value, and any other repeated key keeps the **last**. The mock previously agreed with the runtime on the plain key and diverged only on the bracketed one; making it first-wins for both would have fixed `tags[]` while newly breaking `tags`.

  Both content types now go through one shared rule, which collects into a `Map` and materializes with `Object.fromEntries` rather than assigning into an object literal: `result['__proto__'] = v` hits the inherited setter and drops the field, where the runtime keeps it as an own property. And `packages/testing/tests/controller.test.ts` pins all four combinations ({urlencoded, multipart} × {`tags[]`, `tags`}) by running the same body through the mock and through a real `Application.fetch()` controller, so the two cannot drift apart again.

- c9ee2ea: Fix the controller mock reading repeated query parameters differently from the runtime.

  The mock's `validateQuery()` / `validateQuerySafe()` validated against `this.ctx.req.query()`, which is one value per key. The runtime validates against `flattenRequestQueries`, which reads `ctx.req.queries()` and returns `values.length === 1 ? values[0] : values` — so a repeated key arrives as an **array** and a single occurrence as a string. For `?tag=a&tag=b`, a `z.array(...)` schema saw `['a', 'b']` in production and `'b'` in the mock, letting a controller test pass on behavior production does not have (or fail on behavior it does).

  Both surfaces now flatten through one shared rule that mirrors `flattenRequestQueries` exactly. `queries()` is optional on `ControllerContext`, so a context that lacks one re-derives the same grouping from the required `req.url`; the one thing it must not fall back to is `query()`, which is single-valued by construction and is the divergence being closed.

  The mock's no-arg `ctx.req.query()` was built with `Object.fromEntries(searchParams.entries())`, keeping the **last** occurrence of a repeated key, while Hono's keeps the **first** (`?tag=a&tag=b` reads back as `a`). That second divergence is fixed too.

  `packages/testing/tests/controller.test.ts` pins the parity by running the same URL through the mock and through a real `Application.fetch()` controller, covering a repeated key and a single-occurrence key in one comparison, so the two cannot drift apart again.

- 9e19202: A request body the form parser cannot decode fails validation instead of crashing the request.

  Sending a body the form parser rejects — a `Content-Type: multipart/form-data` with no usable boundary, say — used to get a different answer depending on which validation path read it. A route contract and the `validateRequest()` / `validateRequestWith()` middleware let the parser's `TypeError` escape, so the client got a **500** whose body reported the exception and a stack trace; `Controller.validateBody()` caught it and validated `{}` instead. Three readers of the same request, three answers.

  A malformed body is a client error, so it is now treated as one: the parse step falls back to `{}` and the schema decides, which puts it alongside every other body-validation failure — a 422 for any schema that rejects `{}`. The fallback lives in `parseRequestBody()`, which is also what `parseRequestPayload()` reads, so the field-by-field callers stop throwing on one too: `Controller.input()` / `only()` / `except()` / `has()`, `FormRequest` rules, and broadcast channel authorization, which answers its usual 400 (`No channel specified`) rather than a 500.

  **This changes a status code.** A client branching on 500 for a malformed form body now sees whatever its schema decides — 422 for the common case. The response body is the ordinary validation-error shape rather than an exception report; leaking the parser's message and stack to the client was itself part of the old behavior.

  Two things this deliberately does not change. An all-optional object schema keeps _passing_ on an undecodable body, because the fallback is `{}` and not `undefined` — the same answer it has always given for an empty POST or malformed JSON. And it covers the paths that hand the body to a schema, not every read of one: CSRF token extraction catches the parser's error itself and fails closed at 403, unchanged. `Controller.file()` / `files()` parse the multipart body themselves rather than through this fallback, and get their own guard — see the accompanying note.

  `Controller.getRawBody()` drops its own now-redundant fallback and reads the shared one. `@guren/testing`'s controller mock does the same, and its parser's fallback now covers the whole body read rather than one content type, so the mock and the runtime give the same answer for an undecodable body. A ctx carrying no request at all still throws there rather than reading as `{}` — that is a broken test setup, not an unparseable body.

- 4335cbc: `Controller.file()` / `files()` report no upload for a request body the form parser cannot decode, instead of crashing the request.

  Both helpers parsed the multipart body themselves, unguarded. A body the parser rejects — a `Content-Type: multipart/form-data` carrying no usable boundary, say — made that parse throw a `TypeError`, which escaped the action as a **500** whose body reported the exception and a stack trace. Any route reading an upload was one malformed request away from that, whether or not it also validated a body.

  An undecodable body carries no file, so it is now answered as one: `file()` returns `null` and `files()` returns `[]` — the same answers both already give for a field that is simply absent. Callers that already handle "no file was uploaded" need no change; the throw is what goes away.

  This finishes the surface started by the empty-object fallback in `parseRequestBody()`, which fixed the body-_validation_ paths and named these two as a known exclusion. They stay separate on purpose rather than sharing that fallback: it parses without `{ all: true }` and flattens a repeated field to its first value, so routing the upload helpers through it would silently reduce `files()` to one file per field. The shared rule is a guarded multipart parse of their own, which keeps `{ all: true }`.

  Like the fallback it sits beside, the guard does not distinguish whose fault the parse failure was: a body the client could never have sent correctly and a body already consumed upstream — middleware reading `ctx.req.raw` directly, bypassing Hono's cache — both read as "no upload" here. That is deliberate for the same reason, telling the two apart means matching runtime-specific error codes that differ on Bun, Node and Workers. The cost is worth naming: a middleware-ordering bug that used to surface as a loud 500 now reads as an absent file.

  **This changes a status code.** A client branching on 500 for a malformed upload now gets whatever the action does with no file — often its own validation error rather than an exception report. Leaking the parser's message and stack to the client was itself part of the old behavior.

  `@guren/testing`'s controller mock has the same guard, so a controller test and the runtime give the same answer for an undecodable upload.

## 1.7.0

### Minor Changes

- 8186771: `createGurenControllerModule()` now covers server-rendered content pages
  (RFC 0014): the mock `Controller.view()` delegates to the real
  `renderDocument()` from `@guren/server` (fragment guard, escaping, and
  response shaping included, so the mock cannot drift), and the mocked module
  exports the real `viteAsset()` — under vitest it takes the deterministic
  dev branch, and a test that forces production gets the real manifest lookup
  including the missing-entry throw. The `hono` peer floor moves to `^4.13.0`
  in line with `@guren/server`.

## 1.6.3

### Patch Changes

- 545522b: Support multipart uploads in the controller test mock: `createControllerModuleMock()`'s `Controller` now implements `file()` and `files()`, and body parsing clones the request so `validateBody()` and `file()` compose on one multipart request — mirroring Hono's parse cache in the real runtime.

## 1.6.2

### Patch Changes

- 7d7ded5: Declare the optional siblings these packages import so their types stop being `any`.

  `@guren/cli` reaches `@guren/openapi`, and `@guren/testing` reaches `@guren/core`,
  through a dynamic `import()` only. Neither was declared, so under each package's
  `tsconfig.build.json` (which clears `paths` so the declaration emitter cannot
  write stray `.d.ts` files beside a sibling's source) the specifier was
  unresolvable, the import was silenced with `@ts-ignore`, and everything inferred
  from it degraded to `any`.

  Both are now declared as **optional peer dependencies**, which resolves them to
  the sibling's real declarations. Neither npm nor bun installs an optional peer
  automatically, so nothing changes about what an app installs — but an app that
  does have the sibling now gets it type-checked, and the mismatch this surfaced
  in `@guren/testing` (its structural `Application` constructor type disagreed
  with the real one about `providers`) is fixed rather than hidden.

- 8871c4c: Build with tsdown instead of tsup, and emit declarations with the native TypeScript 7 compiler. The public file layout of every package is unchanged (same `dist/*.js` / `dist/*.d.ts` entry names, shebangs, and `exports`); only the internal chunk names differ. tsup is unmaintained and its declaration bundler needs the JavaScript compiler API that TypeScript 7 no longer ships.

## 1.6.1

### Patch Changes

- 2f7dfe2: Let `TestApp.create({ providers })` accept a real `ServiceProvider` subclass.

  The option was typed `new (...args: unknown[]) => ProviderLike`. Constructor
  parameters are contravariant and `ServiceProvider`'s constructor takes a
  concrete `Container`, so `unknown` was not assignable to it and _no_ provider
  class satisfied the type — passing one produced `error TS2322: Type 'typeof
DatabaseProvider' is not assignable to type 'ProviderConstructor'`. The
  api-only starter template ships a test file that uses the documented API and
  did not typecheck because of it.

  The parameters are now `any[]`, which is what a constructor-shape type needs
  in order to be assignable from a constructor that takes anything at all. It
  stays structural rather than reusing `@guren/server`'s
  `ServiceProviderConstructor`, so the published `.d.ts` needs nothing to
  resolve: an app that only depends on `@guren/core` would otherwise widen the
  option to `any` under `skipLibCheck` and check nothing at all.

## 1.6.0

### Minor Changes

- a70e741: `createControllerModuleMock()` now includes a `definePlugin` stub mirroring the real factory shape, so controllers that (transitively) import a plugin package load under a mocked `@guren/core`.

## 1.5.0

### Minor Changes

- 0e615fc: First-class support for the HTTP QUERY method (RFC 10008)

  QUERY is safe and idempotent like GET but carries a request body like POST — the right verb for search and filter endpoints whose criteria don't fit in a URL.

  - `router.query(path, options, handler)` registers QUERY routes with the same overloads as the other verbs, on the router and inside `middleware(...)` group builders (which also gain the generic `on()` for arbitrary methods).

  ```ts
  router.query(
    "/posts/search",
    {
      name: "posts.search",
      body: z.object({ keywords: z.array(z.string()) }),
    },
    [PostsController, "search"]
  );
  ```

  - `TestApp.query(path, body?)` drives QUERY routes in tests.
  - Codegen picks QUERY routes up automatically; the generated API client sends them with a body (`client.request('posts.search', { body })`).
  - CSRF protection deliberately skips QUERY by default: it is a safe method, and browsers cannot send it without a CORS preflight. Keep QUERY handlers read-only, or opt into protection via the middleware's `methods` option — the generated client keeps sending the XSRF header on same-origin browser requests, so that opt-in works there (cross-origin clients supply their own header, as with every method).
  - `guren audit` checks body validation on QUERY routes without demanding auth middleware on them, matching GET.
  - The OpenAPI generator now allowlists the methods OpenAPI 3.1 can express and skips others (QUERY included) with a warning — previously a QUERY route would silently produce an invalid document. Mounted docs surface those warnings once via `console.warn`.

  Also fixed: `createCorsMiddleware` used to hand Hono an explicit `allowMethods: undefined`, which erased Hono's default and made every preflight answer without an `Access-Control-Allow-Methods` header. Guren now owns the default list (GET, HEAD, PUT, POST, DELETE, PATCH, QUERY).

  Deployment note: Guren's fetch-based adapters (Bun, the Cloudflare Workers and Vercel plugins) do not block QUERY, but verify your platform's ingress accepts the method — CloudFront, which fronts the app in the Lambda plugin's asset setup, does not forward it.

## 1.4.1

### Patch Changes

- 8bc311d: Keep the query string in the default Inertia page url

  `Controller.inertia()` resolved the page `url` from `ctx.req.path`, which is
  the pathname only — so `usePage().url` never saw the current query
  parameters. Anything deriving state from the query (pagination, filters,
  sort order) silently lost it on every visit, and navigation components that
  propagate the active query onto their links emitted bare paths. The Inertia
  protocol expects `url` to include the query string (`"/posts?page=1"`).

  The default now lives in the `inertia()` engine itself: when `options.url`
  is absent, the page url is derived from `options.request` as the pathname
  plus the query string, kept relative as the protocol expects. This covers
  every caller that hands the engine a request — `Controller.inertia()` and
  direct `inertia()` calls alike — and an explicit `options.url` still
  overrides it. The `@guren/testing` controller mock mirrors the same
  default. On a version-mismatch 409, `X-Inertia-Location` now falls back to
  the absolute request URL when no `url` override is given, matching what the
  client does with that header.

  The `make:auth` scaffolds and the create-app templates no longer pass
  `url: this.request.path` — they rely on the default, so generated apps get
  the query-preserving value instead of re-introducing the lossy form.

## 1.4.0

### Minor Changes

- 025fa34: Wire i18n into the starter templates

  Apps scaffolded from the default and blog blueprints now ship a
  `lang/en/messages.json` catalog and pass `i18n: { supported: ['en'] }` to
  `createApp`; the default blueprint's home page message renders through
  `this.t()`. Adding a locale directory is all it takes to translate the
  app.

  `TestApp.create()` additionally accepts an `i18n` option mirroring
  `createApp({ i18n })`, for tests that assemble an app from parts and hit
  controllers using `this.t()`.

- e87d053: Add `TestApp.fromApp(app)` and make `Application.boot()` idempotent

  Testing against the real application required
  `await app.boot(); TestApp.fromFetch((request) => app.fetch(request))` — and
  the arrow wrapper is load-bearing, because an unbound `app.fetch` reference
  throws (`Application.fetch` reads instance state). `TestApp.fromApp(app)`
  boots the app and binds fetch, removing both the boilerplate and the footgun.

  `Application.boot()` now reuses its first call, so booting twice is a no-op
  rather than mounting security middleware and routes a second time. This also
  covers two callers booting concurrently, which the previous code could not:
  each saw an unbooted app and mounted everything again. A boot that throws is
  not remembered, so a later call attempts boot again — it resumes on a
  partially mounted app rather than starting clean, which is how the Cloudflare
  Workers handler has always treated it.

  This is a behavior change to a public method: a second `boot()` used to
  duplicate the middleware chain and now does nothing.

## 1.3.0

### Minor Changes

- e5b8688: feat: let jobs pin their durable wire identity

  Queue identity was derived entirely from the class name — registration,
  dispatch, and worker lookup all keyed on `jobClass.name`. That breaks a queued
  message whenever the class name changes between the write and the read: a class
  renamed while a backlog drains, or a bundler that mangles identifiers. The
  Vercel plugin hit the second case in production and was fixed at the bundler
  level, but that fix does not reach a user running their own esbuild or rollup
  over a Guren app.

  Jobs may now declare a stable wire name:

  ```ts
  export class SendWelcomeEmailJob extends Job<{ userId: string }> {
    static jobName = "SendWelcomeEmailJob";
  }
  ```

  `registerJob()` and `Job.dispatch()` resolve the name through a new exported
  `resolveJobName()` helper, which `@guren/testing`'s `FakeQueue` uses as well so
  the fake keys jobs exactly as the real driver does. Jobs without a `jobName`
  keep resolving by class name — this is opt-in and backward compatible.

  Only an **own** `jobName` counts. Statics are inherited, so resolving through
  the prototype chain would make every subclass of a pinned job claim its
  parent's identity and evict it from the registry. A subclass that wants to
  share the parent's wire name declares it explicitly.

  ### Upgrading

  The framework's own jobs now declare a `jobName`, pinning their wire name
  against future bundler mangling. In a normal, unmangled build this is a no-op —
  the declared name already equals the class name for both `SendMailJob` and
  `SendNotificationJob` — so it only matters going forward. **If a previous
  deploy was bundled with identifier mangling**, those jobs were queued under the
  mangled name (`a`, `t`, …) and will not resolve against the now-declared one;
  drain the affected queues before upgrading.

  `@guren/testing` now imports `resolveJobName` from `@guren/server`. Its
  `@guren/server` peer range stays at `>=1.0.0` — tightening it would only be
  satisfied once `@guren/server` itself is released at the
  version shipping this feature, which breaks workspace linking against the
  not-yet-released version in the meantime, and `.changeset/config.json`'s
  `onlyUpdatePeerDependentsWhenOutOfRange` deliberately keeps this range wide so
  routine `@guren/server` bumps don't force a spurious major on `@guren/testing`.
  Pair a current `@guren/testing` with a current `@guren/server`.

### Patch Changes

- 57f112f: `createControllerModuleMock()` now exports `ServiceProvider` and `defineModule`.

  A module's `index.ts` calls `defineModule()` and lists providers that extend
  `ServiceProvider`, and both run at import time. A controller test whose subject
  reached a module's public surface therefore failed to load with
  `No "ServiceProvider" export is defined on the "@guren/core" mock`, unless the
  test spread its own stand-ins over the mock.

## 1.2.0

### Minor Changes

- db4450e: Added `@guren/plugin-cloudflare` — the Cloudflare Workers deploy adapter (RFC 0003 Part 1). `createWorkersHandler(app)` wraps a Guren `Application` in a Workers module handler with lazy, deduplicated boot on the first request (bindings arrive with `fetch`, so boot cannot run at module scope) and passes each request's `env`/`ExecutionContext` through to Hono untouched. `getWorkersEnv<Env>()` exposes the first request's bindings to boot-time config behind a write-once holder, and `guren cloudflare:build` assembles a deployable `.cloudflare/` directory: the app's canonical build, a generated worker entry that statically wires the built SSR bundle, copied static assets for Workers Static Assets, and a `wrangler.jsonc` scaffold (D1 binding, `nodejs_compat`, drizzle migrations dir).

  The plugin's provider follows the `definePlugin()` factory shape (`cloudflarePlugin()` — configuration reserved for upcoming session/OAuth-state wiring), so there is no auto-registered class provider; the CLI command works regardless via the `gurenPlugin.commands` manifest.

  Supporting additions: `setInertiaSsrRenderer()` in `@guren/server` registers a process-wide default SSR renderer (per-call `ssr.render` still wins) so filesystem-free runtimes can use a static import instead of the `GUREN_INERTIA_SSR_ENTRY` dynamic import, and `TestApp.fromWorkers(handler, { env })` in `@guren/testing` drives a Workers-style handler with a fake `ExecutionContext` for testing the lazy-boot lifecycle.

### Patch Changes

- 1581bcd: Cover model declarations in the controller module mock.

  `createControllerModuleMock()` stubbed `AuthenticatableModel` but not `defineModel`, so a controller test failed to even load when a model it imported used the function form — which `@guren/core` exports right alongside the class form. The stub also lacked the read/write entry points controllers reach for (`all`, `create`, `findOrFail`, `first`, `select`, `delete`); tests drive model behaviour by spying on those, and a spy cannot replace a method that was never defined.

## 1.1.0

### Minor Changes

- ae185a5: Add `auth` option to `TestApp.create()`, mirroring `createApp({ auth: {} })`, so tests can opt into real session + CSRF middleware instead of the CSRF-bypassing bare app.

  Fix `@guren/testing`'s main entry statically importing `vitest` (via `src/database.ts`) even though `vitest` is an optional peer dependency — importing `TestApp` (or any other main-entry export) previously failed to resolve without `vitest` installed. `useDatabaseTransactions()`/`useTruncateTables()` now resolve their `beforeEach`/`afterEach` hooks through a small runner-agnostic registry: bun:test's injected globals are picked up automatically, and vitest users register hooks by importing `@guren/testing/vitest` once in test setup (already required for `configureInertiaVitest()`).

  **Migration note for existing vitest users:** if you call `useDatabaseTransactions()`/`useTruncateTables()` under vitest without already importing `@guren/testing/vitest` in your setup file, add that import — otherwise these helpers now throw instead of silently working via vitest's ambient `beforeEach`/`afterEach`.

## 1.0.0

### Major Changes

- 73d311c: v1.0 Release Candidate

  New subsystems: OAuth, MySQL adapter, typed broadcasting, OpenAPI generation,
  production error pages, request ID/logging middleware, plugin test harness,
  API-only and worker starter kits.

  DX: Golden path standardization, doctor autofixes, CLI consistency,
  upgrade productization, security defaults.

  Quality: Playwright E2E, CI matrix, nightly canary, benchmarks,
  smoke tests for all starter kits.

  Docs: Task-completion guides (en/ja), plugin authoring guide,
  deployment recipes (Docker, Fly.io, VPS, serverless).

  Governance: API stability tiers, deprecation policy, SemVer guidance,
  RFC process, release cadence, issue triage SLAs.

### Minor Changes

- d3a0d2c: DX fixes from the i18n dogfooding lap:

  - **Middleware `c.header()` now reaches controller responses.** Handlers and controllers return raw `Response` objects, which bypassed Hono's response construction — headers staged via `c.header()` in upstream middleware (e.g. a locale cookie) were silently dropped. Route responses are now rebuilt through `c.newResponse()`, merging prepared headers (`Set-Cookie` appended, the handler's own headers winning otherwise).
  - **`TestApp.withHeaders()` / `withHeader()`**: send custom request headers on every request (Accept-Language, bearer tokens, …). Like `actingAs()` and `json()`, they return a new `TestApp` and compose freely.
  - **`shareInertiaProps()`** merges shared props over previously registered resolvers, so multiple providers can each contribute (auth, i18n, flash, …) without clobbering one another. `getInertiaSharedPropsResolver()` is now exported for manual composition.
  - **Docs**: global middleware must be attached in a provider's `register()` — routes mount before `boot()`, so `app.use()` from `boot()` never applies. Documented in the architecture guide (en/ja).

- 379d57e: First-class file uploads:

  - **`this.file(name)` / `this.files(name)` controller helpers** — read uploaded files from multipart requests (null/empty-safe, composes with other body reads via Hono's cached parseBody). Previously controllers had to call `this.request.parseBody()` and duck-type the result.
  - **`TestApp` accepts `FormData` bodies** — `csrf.post('/tasks/1/attachments', formData)` sends real multipart requests, so upload endpoints are finally testable.

- f7de890: Final API freeze pass before 1.0, driven by an adversarial pre-release review:

  - **`QueryBuilder.update()` now enforces the fillable allowlist** exactly like `Model.update()` (it previously bypassed mass-assignment protection entirely); `QueryBuilder.forceUpdate()` is the trusted-data escape hatch.
  - **Redis stores are now importable**: `@guren/core/redis` (and `@guren/server/redis`) ship `RedisSessionStore`, `RedisRateLimitStore`, `RedisSlidingWindowRateLimitStore`, `RedisApiTokenStore`, `RedisPasswordResetStore`, `RedisEmailVerificationStore`, and the new `RedisOAuthStateStore`. The default `MemoryOAuthStateStore` is now bounded (10k entries with expiry sweep) to prevent memory-exhaustion DoS.
  - **`PaginationMeta` name collision resolved**: the ORM's pagination meta is now `ModelPaginationMeta`; `PaginationMeta` from `@guren/core` unambiguously refers to the resource/paginator shape.
  - **React is a peer dependency**: `@guren/inertia-client` moves `react`/`react-dom` to peerDependencies, and `@guren/server` makes `@guren/inertia-client` an optional peer — API-only apps no longer pull React transitively.
  - **`@guren/testing/vitest` subpath**: vitest/React helpers move out of the root barrel so `bun:test` users don't need the React test stack; the related peer deps are marked optional.
  - **`Hash` is runtime-safe**: it now points at `DefaultHasher`, which delegates to Bun's scrypt on Bun and the Node implementation elsewhere (Lambda on Node no longer crashes).
  - Smaller freeze items: `ApplicationOptions`/`AuthPluginOptions` exported, unimplemented `Command.callSilent()` removed, `FormRequest` marked `@deprecated`, `MemoryQueueDriver`/`SyncQueueDriver`/`RedisQueueDriver` aliases added, internal ORM plumbing removed from the `@guren/core` allowlist, `nodemailer` bumped to v9 (HIGH advisory), stray `./dist/*` export wildcard removed.
  - **Docs**: broadcasting client flow rewritten around the `connected` handshake and `clientId` subscription (the previous example authorized but never subscribed), array-style query params documented, rc → 1.0.0 migration notes added, MySQL support matrix corrected, rate-limiting/serverless guides point at the shipped Redis stores.

- 4011200: Second round of real-app (Kadai) fixes:

  - **@guren/cli codegen: inherited page props are no longer dropped.** `interface Props extends PaginatedPageProps<T> { ... }` now extracts as an intersection of the heritage clauses and the body. Previously only the body was captured — an empty-bodied extends silently degraded the page contract to `{}` (no type checking at all), and adding any own member made the inherited members vanish from the contract, rejecting valid controller props.
  - **@guren/testing: `TestApp.withCsrf()`** primes CSRF like a real browser — GETs a page, captures the session and XSRF-TOKEN cookies, and sends them (plus `X-XSRF-TOKEN`) on subsequent requests, so mutating endpoints are finally testable against apps with CSRF enabled.
  - **@guren/orm: `GUREN_QUIET_DUPLICATE_ORM=1`** silences the duplicate-copy warning for environments where two copies coexist by design (e.g. monorepo dev with src + dist).

- ac73182: Added SSR support, ORM relationships, pagination, and authentication enhancements.

### Patch Changes

- c2f318d: Align all packages to rc.10.
- e74eab5: fix(ci): upgrade to Node 24 for npm OIDC trusted publishing
- dcee3ee: fix(server): use figlet importable-fonts for bundled builds
- b3c9414: feat(cli): add @guren/plugin-vercel and remove legacy deploy vercel target
  fix(create-app,orm,cli): fix blog blueprint SQLite support and DX issues
  fix(create-app): comment out VITE_DEV_SERVER_URL in template .env
- 73d311c: Align all packages to rc.9.
- 5fbd7e7: Pinned dependencies to specific versions for consistency across packages
- 83ca2c2: Fix critical scaffold-to-runtime breakages found by dogfooding the published packages:

  - **@guren/server**: stop bundling `@guren/orm` (now a real dependency). The bundled copy created a second `Model`/`DrizzleAdapter` instance, so `configureOrm()` never reached `AuthenticatableModel` and every auth query failed with "database has not been configured" in published apps.
  - **@guren/cli `add auth`**: schema updates and the users migration now respect the app's database dialect (sqlite/postgres/mysql) instead of always emitting Postgres SQL; the migration is generated via drizzle-kit instead of a loose `.sql` file that `db:migrate` never executed; `createApp()` is patched with `auth: {}` so sessions and CSRF actually mount.
  - **@guren/cli `add resource`**: honors `--fields` (previously silently ignored) and adds `--public`; delegates file generation to the `make:feature` templates; registers the route group with typed body contracts — the previous insertion regex never matched the starter template, so routes were silently never registered.
  - **@guren/cli `codegen`**: generates route/data/channel/API-client artifacts by default (previously skipped silently unless `--routes` was passed, leaving `routes.gen.ts` empty).
  - **@guren/orm**: warn when the migrations folder contains loose `.sql` files that the drizzle migrator will not execute; export `jsonb` from `@guren/orm/drizzle`.
  - **@guren/inertia-client**: add missing `./typed-forms` and `./components` export map entries (imports failed to resolve in published apps).
  - **create-guren-app**: `--auth` now runs after dependency installation using the app-local CLI and reports failures honestly (previously it always failed silently when run via bunx, yet printed a success message).
  - Docs: quick start now pins `create-guren-app@rc` (npm `latest` still points at the old 0.2.0 alpha) and reflects the SQLite default.

- 38bd637: Ensure dev asset server resolves and serves Inertia client chunks so the scaffold works in dev.
- da8707f: The release build runs build:create-app so the CLI binary is bundled.
- afe4bfd: Two fixes surfaced by dogfooding i18n in a real app:

  - **CSRF cookie refresh no longer wipes other cookies.** `setXsrfCookie` replaced the `Set-Cookie` header on the finalized response, silently dropping any cookie appended by inner middleware or handlers (e.g. a `locale` cookie). It now appends.
  - **`I18nConfig` accepts a `loader` option** as the i18n guide documents. Previously only `path` existed, so `MemoryLoader` (or any custom `TranslationLoader`) could not be injected into `createI18n` / `new I18nManager()`. `loader` takes precedence over `path`.

- 57f6f35: Fixes and features from building a real app (Kadai) on the published packages:

  - **@guren/server: entry bundles now share chunks** (tsup `splitting: true`). Each entry point previously bundled its own copy of module-level state, so `registerJob()` via the root entry and `Worker` via `./queue` used different job registries — jobs failed with "Job class not found". The same duplication affected the mail manager and queue driver globals.
  - **@guren/server: new `SyncDriver` (queue) and `LogTransport` (mail)** — the template `.env` defaults (`QUEUE_CONNECTION=sync`, `MAIL_MAILER=log`) previously named drivers that did not exist. Sync dispatch executes jobs inline with no worker process; the log transport writes full messages to server output. The `add queue` / `add mail` blueprints now honor these env vars and default to sync/log.
  - **@guren/orm: multi-relation type fix** — `findWith(id, ['a', 'b'])` and `with(['a', 'b'])` typed their results as a union of single-relation picks instead of an intersection, making relation properties inaccessible.
  - **@guren/orm: `QueryBuilder.paginate()` accepts an options object** (`{ page, perPage }`) in addition to positional arguments, matching `Model.paginate()`.

- 7fbf1de: Accept Hono middleware as a terminal route handler:

  - **`RouteHandler` now includes `(c, next)` signatures**, so any Hono `MiddlewareHandler` — including `broadcast.sseMiddleware()` and `broadcast.authMiddleware()` — can be passed directly to `router.get()` / `router.post()` as the docs show, without wrapper closures or `as Promise<Response>` casts.
  - **Responses set via `c.res` are honored**: a middleware mounted as a handler that finalizes the response through `next()` or `c.res =` no longer gets clobbered by a synthesized `204 No Content`. Plain handlers returning `undefined` still produce `204`.

- 08ac277: Updated the scaffolded app template so new projects pull in the freshly published prerelease.
- c10691c: Three bug fixes ahead of 1.0:

  - **Nested eager loading now works at any depth** (#15). `User.with('posts.comments.author')` previously loaded two levels and silently left deeper relations unloaded when going through the query builder. `QueryBuilder` now delegates the full dotted path to `Model.loadRelationInto`, which recurses correctly.
  - **Auth context is available to middleware registered before `boot()`** (#13). The fallback auth context (apps without `options.auth`) is attached in the `Application` constructor, and the context resolves its session lazily — so `app.use(requireAuthenticated())` before `boot()` responds 401 instead of throwing, regardless of session middleware ordering.
  - **Route contracts accept array-style query strings** (#12). `?tag=a&tag=b` now reaches query schemas as `{ tag: ['a', 'b'] }` (single occurrences stay plain strings), matching the controller-side `validateQuery` behavior. Schemas that expect a plain string for a key clients may repeat should switch to `z.array(...)` or accept both.
  - **`guren add oauth` now generates code that compiles.** The scaffolded controller named its action `redirect`, shadowing the base `Controller.redirect()` helper (infinite recursion) and failing to typecheck; the route-param validator also rejected `string | undefined`. The action is now `redirectToProvider` and the validator handles missing params.

- a1fc6ec: Two security defaults locked in ahead of 1.0:

  - **Strict mass assignment.** When a model defines `fillable`, `create()`/`update()` now throw a `MassAssignmentException` naming any field outside the allowlist instead of silently discarding it (silent drops surfaced as NOT NULL violations far from the cause, and masked injection attempts). Use the new `forceCreate()` / `forceUpdate()` for trusted server-side data, or set `static strictFillable = false` per model to restore the old behavior. The `guarded` path is unchanged.
  - **`auth.user()` never exposes credentials.** The session guard sanitizes user records before caching or returning them: the password column, remember-token column, and the model's `static hidden` fields are stripped. Credential checks still run on the raw record internally, so login and remember-me behave exactly as before — but sharing `auth.user` into Inertia props no longer leaks `passwordHash` to the browser. Custom user providers can opt in via the new optional `UserProvider.sanitize()`. `guren add auth` now generates the User model with `static hidden = ['passwordHash', 'rememberToken']`.

- d8c572a: Fix the project created with the `create-guren-app` command so it can start successfully.
- 8ee89bb: Quality hardening: database-matrix runtime gates, upgrade-path protection, and add-on runtime smokes:

  - **PostgreSQL golden-path gate**: the scaffold→auth→CRUD runtime smoke now also runs against PostgreSQL in CI and the release workflow (dedicated `guren_smoke` database locally so developer data is never touched), verifying dialect-aware scaffolds, `resetDatabase()`, and `migrationStatus()` on pg for every release.
  - **`guren upgrade` works for the rc channel**: previously only `--canary` was supported, leaving rc users with no tool-assisted upgrade. `guren upgrade` now aligns every `@guren/*` package to a resolved dist-tag version (default `rc`, override with `--tag`), and warns when nested duplicate `@guren` copies survive in node_modules with the exact dedupe command.
  - **Duplicate-copy runtime guard**: loading two copies of `@guren/orm` (mixed versions) now prints a loud diagnostic explaining why database access fails and how to fix it, instead of failing silently with "database has not been configured".
  - **`Mail#build()` runs automatically**: scaffolded mailables previously threw "Email must have a subject" because `send()`/`queue()` never invoked `build()` — every user following the `add mail` scaffold hit this. Found by the new add-on runtime smoke, which now dispatches the scaffolded queue job and sends the scaffolded mailable on every release.

- 3add058: Fixed registerDevAssets to resolve the bundled Inertia client via @guren/inertia-client/app, rebuilt @guren/server, and confirmed the scaffolded app now loads without blank-screen 404s.
- 7f52ba4: Add open-source metadata, licensing, and community docs to prepare the packages for an initial public release.
- bba40d6: Runtime release gate, unified drizzle-kit migrations, and richer relations:

  - **Golden-path runtime smoke**: the release workflow now boots a scaffolded app and drives login, CRUD, CSRF, and auth rejection over HTTP before publishing — the class of published-artifact-only breakage fixed in rc.20 can no longer ship.
  - **Migrations unified on drizzle-kit**: `createSqliteDatabase`/`createPostgresDatabase`/`createMySqlDatabase` now expose `resetDatabase()` and `migrationStatus()`, making `guren db:reset`, `db:fresh`, and `db:status` work out of the box (all three previously failed on scaffolded apps). `db:rollback` now explains that drizzle-kit migrations are forward-only and points to `db:reset` or a compensating forward migration; the dead flat-SQL rollback tracker was removed.
  - **Relations**: nested eager loading with dot notation (`User.with('posts.comments')` — previously documented but not implemented) and `withCount()` (`users[0].postsCount`) for hasMany/hasOne/belongsTo/morphMany. Relation declarations no longer need `typeof` guards or `as any` casts; the testing mocks now include relation registrars so model modules load cleanly under Vitest.
  - Templates export `resetDatabase`/`migrationStatus` from config/database.ts and ship `db:reset`/`db:status` scripts; relationship docs updated (EN/JA) with the clean declaration pattern and `withCount`.

- a835522: Secure-by-default hardening and AI-agent tooling:

  - `guren audit` command: validates auth/validation coverage on mutating routes, detects raw SQL, secrets, and mass assignment risks
  - `make:feature` now scaffolds auth checks by default (`--public` to opt out) and supports `--policy`
  - Authorization gate wiring, hardened auth/storage/mail/error rendering
  - Inertia asset version mismatch handling
  - drizzle-orm / drizzle-kit upgraded to 1.0.0-rc.1
  - Migration tracker SQL escaping fix and dependency vulnerability patches

- 42c6053: Make SSE broadcasting actually reachable from clients:

  - **The SSE stream announces the connection** with a `connected` event carrying the `clientId` and any already-subscribed channels. Previously clients had no way to learn their id, and no HTTP path ever subscribed a client to a channel — SSE connections received pings but never a single broadcast event.
  - **`?channels=a,b` query subscriptions** on the SSE endpoint: requested channels are authorized against the connecting user (`sseMiddleware({ getUser })`) and subscribed before the stream starts, so a bare `EventSource` works for public channels.
  - **`POST /broadcasting/auth` subscribes as well as authorizes** when the payload includes the `clientId`, returning `{ authorized, subscribed }` per channel.
  - **Unregistered `private-`/`presence-` channels now default to deny** instead of public access — a missing channel registration no longer silently exposes a private channel.

- 11e876c: first release
- Updated dependencies [c2f318d]
- Updated dependencies [e74eab5]
- Updated dependencies [dcee3ee]
- Updated dependencies [b3c9414]
- Updated dependencies [73d311c]
- Updated dependencies [5fbd7e7]
- Updated dependencies [83ca2c2]
- Updated dependencies [38bd637]
- Updated dependencies [d3a0d2c]
- Updated dependencies [379d57e]
- Updated dependencies [da8707f]
- Updated dependencies [afe4bfd]
- Updated dependencies [57f6f35]
- Updated dependencies [7fbf1de]
- Updated dependencies [08ac277]
- Updated dependencies [c10691c]
- Updated dependencies [a1fc6ec]
- Updated dependencies [f7de890]
- Updated dependencies [4011200]
- Updated dependencies [d8c572a]
- Updated dependencies [8ee89bb]
- Updated dependencies [3add058]
- Updated dependencies [7f52ba4]
- Updated dependencies [bba40d6]
- Updated dependencies [a835522]
- Updated dependencies [42c6053]
- Updated dependencies [ac73182]
- Updated dependencies [11e876c]
- Updated dependencies [73d311c]
  - @guren/server@1.0.0

## 1.0.0-rc.26

### Minor Changes

- f7de890: Final API freeze pass before 1.0, driven by an adversarial pre-release review:

  - **`QueryBuilder.update()` now enforces the fillable allowlist** exactly like `Model.update()` (it previously bypassed mass-assignment protection entirely); `QueryBuilder.forceUpdate()` is the trusted-data escape hatch.
  - **Redis stores are now importable**: `@guren/core/redis` (and `@guren/server/redis`) ship `RedisSessionStore`, `RedisRateLimitStore`, `RedisSlidingWindowRateLimitStore`, `RedisApiTokenStore`, `RedisPasswordResetStore`, `RedisEmailVerificationStore`, and the new `RedisOAuthStateStore`. The default `MemoryOAuthStateStore` is now bounded (10k entries with expiry sweep) to prevent memory-exhaustion DoS.
  - **`PaginationMeta` name collision resolved**: the ORM's pagination meta is now `ModelPaginationMeta`; `PaginationMeta` from `@guren/core` unambiguously refers to the resource/paginator shape.
  - **React is a peer dependency**: `@guren/inertia-client` moves `react`/`react-dom` to peerDependencies, and `@guren/server` makes `@guren/inertia-client` an optional peer — API-only apps no longer pull React transitively.
  - **`@guren/testing/vitest` subpath**: vitest/React helpers move out of the root barrel so `bun:test` users don't need the React test stack; the related peer deps are marked optional.
  - **`Hash` is runtime-safe**: it now points at `DefaultHasher`, which delegates to Bun's scrypt on Bun and the Node implementation elsewhere (Lambda on Node no longer crashes).
  - Smaller freeze items: `ApplicationOptions`/`AuthPluginOptions` exported, unimplemented `Command.callSilent()` removed, `FormRequest` marked `@deprecated`, `MemoryQueueDriver`/`SyncQueueDriver`/`RedisQueueDriver` aliases added, internal ORM plumbing removed from the `@guren/core` allowlist, `nodemailer` bumped to v9 (HIGH advisory), stray `./dist/*` export wildcard removed.
  - **Docs**: broadcasting client flow rewritten around the `connected` handshake and `clientId` subscription (the previous example authorized but never subscribed), array-style query params documented, rc → 1.0.0 migration notes added, MySQL support matrix corrected, rate-limiting/serverless guides point at the shipped Redis stores.

### Patch Changes

- Updated dependencies [f7de890]
  - @guren/server@1.0.0-rc.26

## 1.0.0-rc.25

### Patch Changes

- a1fc6ec: Two security defaults locked in ahead of 1.0:

  - **Strict mass assignment.** When a model defines `fillable`, `create()`/`update()` now throw a `MassAssignmentException` naming any field outside the allowlist instead of silently discarding it (silent drops surfaced as NOT NULL violations far from the cause, and masked injection attempts). Use the new `forceCreate()` / `forceUpdate()` for trusted server-side data, or set `static strictFillable = false` per model to restore the old behavior. The `guarded` path is unchanged.
  - **`auth.user()` never exposes credentials.** The session guard sanitizes user records before caching or returning them: the password column, remember-token column, and the model's `static hidden` fields are stripped. Credential checks still run on the raw record internally, so login and remember-me behave exactly as before — but sharing `auth.user` into Inertia props no longer leaks `passwordHash` to the browser. Custom user providers can opt in via the new optional `UserProvider.sanitize()`. `guren add auth` now generates the User model with `static hidden = ['passwordHash', 'rememberToken']`.

- Updated dependencies [a1fc6ec]
  - @guren/server@1.0.0-rc.25

## 1.0.0-rc.24

### Patch Changes

- c10691c: Three bug fixes ahead of 1.0:

  - **Nested eager loading now works at any depth** (#15). `User.with('posts.comments.author')` previously loaded two levels and silently left deeper relations unloaded when going through the query builder. `QueryBuilder` now delegates the full dotted path to `Model.loadRelationInto`, which recurses correctly.
  - **Auth context is available to middleware registered before `boot()`** (#13). The fallback auth context (apps without `options.auth`) is attached in the `Application` constructor, and the context resolves its session lazily — so `app.use(requireAuthenticated())` before `boot()` responds 401 instead of throwing, regardless of session middleware ordering.
  - **Route contracts accept array-style query strings** (#12). `?tag=a&tag=b` now reaches query schemas as `{ tag: ['a', 'b'] }` (single occurrences stay plain strings), matching the controller-side `validateQuery` behavior. Schemas that expect a plain string for a key clients may repeat should switch to `z.array(...)` or accept both.
  - **`guren add oauth` now generates code that compiles.** The scaffolded controller named its action `redirect`, shadowing the base `Controller.redirect()` helper (infinite recursion) and failing to typecheck; the route-param validator also rejected `string | undefined`. The action is now `redirectToProvider` and the validator handles missing params.

- Updated dependencies [c10691c]
  - @guren/server@1.0.0-rc.24

## 1.0.0-rc.23

### Minor Changes

- d3a0d2c: DX fixes from the i18n dogfooding lap:

  - **Middleware `c.header()` now reaches controller responses.** Handlers and controllers return raw `Response` objects, which bypassed Hono's response construction — headers staged via `c.header()` in upstream middleware (e.g. a locale cookie) were silently dropped. Route responses are now rebuilt through `c.newResponse()`, merging prepared headers (`Set-Cookie` appended, the handler's own headers winning otherwise).
  - **`TestApp.withHeaders()` / `withHeader()`**: send custom request headers on every request (Accept-Language, bearer tokens, …). Like `actingAs()` and `json()`, they return a new `TestApp` and compose freely.
  - **`shareInertiaProps()`** merges shared props over previously registered resolvers, so multiple providers can each contribute (auth, i18n, flash, …) without clobbering one another. `getInertiaSharedPropsResolver()` is now exported for manual composition.
  - **Docs**: global middleware must be attached in a provider's `register()` — routes mount before `boot()`, so `app.use()` from `boot()` never applies. Documented in the architecture guide (en/ja).

### Patch Changes

- Updated dependencies [d3a0d2c]
  - @guren/server@1.0.0-rc.23

## 1.0.0-rc.22

### Patch Changes

- afe4bfd: Two fixes surfaced by dogfooding i18n in a real app:

  - **CSRF cookie refresh no longer wipes other cookies.** `setXsrfCookie` replaced the `Set-Cookie` header on the finalized response, silently dropping any cookie appended by inner middleware or handlers (e.g. a `locale` cookie). It now appends.
  - **`I18nConfig` accepts a `loader` option** as the i18n guide documents. Previously only `path` existed, so `MemoryLoader` (or any custom `TranslationLoader`) could not be injected into `createI18n` / `new I18nManager()`. `loader` takes precedence over `path`.

- 7fbf1de: Accept Hono middleware as a terminal route handler:

  - **`RouteHandler` now includes `(c, next)` signatures**, so any Hono `MiddlewareHandler` — including `broadcast.sseMiddleware()` and `broadcast.authMiddleware()` — can be passed directly to `router.get()` / `router.post()` as the docs show, without wrapper closures or `as Promise<Response>` casts.
  - **Responses set via `c.res` are honored**: a middleware mounted as a handler that finalizes the response through `next()` or `c.res =` no longer gets clobbered by a synthesized `204 No Content`. Plain handlers returning `undefined` still produce `204`.

- Updated dependencies [afe4bfd]
- Updated dependencies [7fbf1de]
  - @guren/server@1.0.0-rc.22

## 1.0.0-rc.21

### Patch Changes

- 42c6053: Make SSE broadcasting actually reachable from clients:

  - **The SSE stream announces the connection** with a `connected` event carrying the `clientId` and any already-subscribed channels. Previously clients had no way to learn their id, and no HTTP path ever subscribed a client to a channel — SSE connections received pings but never a single broadcast event.
  - **`?channels=a,b` query subscriptions** on the SSE endpoint: requested channels are authorized against the connecting user (`sseMiddleware({ getUser })`) and subscribed before the stream starts, so a bare `EventSource` works for public channels.
  - **`POST /broadcasting/auth` subscribes as well as authorizes** when the payload includes the `clientId`, returning `{ authorized, subscribed }` per channel.
  - **Unregistered `private-`/`presence-` channels now default to deny** instead of public access — a missing channel registration no longer silently exposes a private channel.

- Updated dependencies [42c6053]
  - @guren/server@1.0.0-rc.21

## 1.0.0-rc.20

### Minor Changes

- 379d57e: First-class file uploads:

  - **`this.file(name)` / `this.files(name)` controller helpers** — read uploaded files from multipart requests (null/empty-safe, composes with other body reads via Hono's cached parseBody). Previously controllers had to call `this.request.parseBody()` and duck-type the result.
  - **`TestApp` accepts `FormData` bodies** — `csrf.post('/tasks/1/attachments', formData)` sends real multipart requests, so upload endpoints are finally testable.

### Patch Changes

- Updated dependencies [379d57e]
  - @guren/server@1.0.0-rc.20

## 1.0.0-rc.19

### Minor Changes

- 4011200: Second round of real-app (Kadai) fixes:

  - **@guren/cli codegen: inherited page props are no longer dropped.** `interface Props extends PaginatedPageProps<T> { ... }` now extracts as an intersection of the heritage clauses and the body. Previously only the body was captured — an empty-bodied extends silently degraded the page contract to `{}` (no type checking at all), and adding any own member made the inherited members vanish from the contract, rejecting valid controller props.
  - **@guren/testing: `TestApp.withCsrf()`** primes CSRF like a real browser — GETs a page, captures the session and XSRF-TOKEN cookies, and sends them (plus `X-XSRF-TOKEN`) on subsequent requests, so mutating endpoints are finally testable against apps with CSRF enabled.
  - **@guren/orm: `GUREN_QUIET_DUPLICATE_ORM=1`** silences the duplicate-copy warning for environments where two copies coexist by design (e.g. monorepo dev with src + dist).

### Patch Changes

- Updated dependencies [4011200]
  - @guren/server@1.0.0-rc.19

## 1.0.0-rc.18

### Patch Changes

- 57f6f35: Fixes and features from building a real app (Kadai) on the published packages:

  - **@guren/server: entry bundles now share chunks** (tsup `splitting: true`). Each entry point previously bundled its own copy of module-level state, so `registerJob()` via the root entry and `Worker` via `./queue` used different job registries — jobs failed with "Job class not found". The same duplication affected the mail manager and queue driver globals.
  - **@guren/server: new `SyncDriver` (queue) and `LogTransport` (mail)** — the template `.env` defaults (`QUEUE_CONNECTION=sync`, `MAIL_MAILER=log`) previously named drivers that did not exist. Sync dispatch executes jobs inline with no worker process; the log transport writes full messages to server output. The `add queue` / `add mail` blueprints now honor these env vars and default to sync/log.
  - **@guren/orm: multi-relation type fix** — `findWith(id, ['a', 'b'])` and `with(['a', 'b'])` typed their results as a union of single-relation picks instead of an intersection, making relation properties inaccessible.
  - **@guren/orm: `QueryBuilder.paginate()` accepts an options object** (`{ page, perPage }`) in addition to positional arguments, matching `Model.paginate()`.

- Updated dependencies [57f6f35]
  - @guren/server@1.0.0-rc.18

## 1.0.0-rc.17

### Patch Changes

- 8ee89bb: Quality hardening: database-matrix runtime gates, upgrade-path protection, and add-on runtime smokes:

  - **PostgreSQL golden-path gate**: the scaffold→auth→CRUD runtime smoke now also runs against PostgreSQL in CI and the release workflow (dedicated `guren_smoke` database locally so developer data is never touched), verifying dialect-aware scaffolds, `resetDatabase()`, and `migrationStatus()` on pg for every release.
  - **`guren upgrade` works for the rc channel**: previously only `--canary` was supported, leaving rc users with no tool-assisted upgrade. `guren upgrade` now aligns every `@guren/*` package to a resolved dist-tag version (default `rc`, override with `--tag`), and warns when nested duplicate `@guren` copies survive in node_modules with the exact dedupe command.
  - **Duplicate-copy runtime guard**: loading two copies of `@guren/orm` (mixed versions) now prints a loud diagnostic explaining why database access fails and how to fix it, instead of failing silently with "database has not been configured".
  - **`Mail#build()` runs automatically**: scaffolded mailables previously threw "Email must have a subject" because `send()`/`queue()` never invoked `build()` — every user following the `add mail` scaffold hit this. Found by the new add-on runtime smoke, which now dispatches the scaffolded queue job and sends the scaffolded mailable on every release.

- Updated dependencies [8ee89bb]
  - @guren/server@1.0.0-rc.17

## 1.0.0-rc.16

### Patch Changes

- bba40d6: Runtime release gate, unified drizzle-kit migrations, and richer relations:

  - **Golden-path runtime smoke**: the release workflow now boots a scaffolded app and drives login, CRUD, CSRF, and auth rejection over HTTP before publishing — the class of published-artifact-only breakage fixed in rc.20 can no longer ship.
  - **Migrations unified on drizzle-kit**: `createSqliteDatabase`/`createPostgresDatabase`/`createMySqlDatabase` now expose `resetDatabase()` and `migrationStatus()`, making `guren db:reset`, `db:fresh`, and `db:status` work out of the box (all three previously failed on scaffolded apps). `db:rollback` now explains that drizzle-kit migrations are forward-only and points to `db:reset` or a compensating forward migration; the dead flat-SQL rollback tracker was removed.
  - **Relations**: nested eager loading with dot notation (`User.with('posts.comments')` — previously documented but not implemented) and `withCount()` (`users[0].postsCount`) for hasMany/hasOne/belongsTo/morphMany. Relation declarations no longer need `typeof` guards or `as any` casts; the testing mocks now include relation registrars so model modules load cleanly under Vitest.
  - Templates export `resetDatabase`/`migrationStatus` from config/database.ts and ship `db:reset`/`db:status` scripts; relationship docs updated (EN/JA) with the clean declaration pattern and `withCount`.

- Updated dependencies [bba40d6]
  - @guren/server@1.0.0-rc.16

## 1.0.0-rc.15

### Patch Changes

- 83ca2c2: Fix critical scaffold-to-runtime breakages found by dogfooding the published packages:

  - **@guren/server**: stop bundling `@guren/orm` (now a real dependency). The bundled copy created a second `Model`/`DrizzleAdapter` instance, so `configureOrm()` never reached `AuthenticatableModel` and every auth query failed with "database has not been configured" in published apps.
  - **@guren/cli `add auth`**: schema updates and the users migration now respect the app's database dialect (sqlite/postgres/mysql) instead of always emitting Postgres SQL; the migration is generated via drizzle-kit instead of a loose `.sql` file that `db:migrate` never executed; `createApp()` is patched with `auth: {}` so sessions and CSRF actually mount.
  - **@guren/cli `add resource`**: honors `--fields` (previously silently ignored) and adds `--public`; delegates file generation to the `make:feature` templates; registers the route group with typed body contracts — the previous insertion regex never matched the starter template, so routes were silently never registered.
  - **@guren/cli `codegen`**: generates route/data/channel/API-client artifacts by default (previously skipped silently unless `--routes` was passed, leaving `routes.gen.ts` empty).
  - **@guren/orm**: warn when the migrations folder contains loose `.sql` files that the drizzle migrator will not execute; export `jsonb` from `@guren/orm/drizzle`.
  - **@guren/inertia-client**: add missing `./typed-forms` and `./components` export map entries (imports failed to resolve in published apps).
  - **create-guren-app**: `--auth` now runs after dependency installation using the app-local CLI and reports failures honestly (previously it always failed silently when run via bunx, yet printed a success message).
  - Docs: quick start now pins `create-guren-app@rc` (npm `latest` still points at the old 0.2.0 alpha) and reflects the SQLite default.

- Updated dependencies [83ca2c2]
  - @guren/server@1.0.0-rc.15

## 1.0.0-rc.14

### Patch Changes

- Secure-by-default hardening and AI-agent tooling:

  - `guren audit` command: validates auth/validation coverage on mutating routes, detects raw SQL, secrets, and mass assignment risks
  - `make:feature` now scaffolds auth checks by default (`--public` to opt out) and supports `--policy`
  - Authorization gate wiring, hardened auth/storage/mail/error rendering
  - Inertia asset version mismatch handling
  - drizzle-orm / drizzle-kit upgraded to 1.0.0-rc.1
  - Migration tracker SQL escaping fix and dependency vulnerability patches

- Updated dependencies
  - @guren/server@1.0.0-rc.14

## 1.0.0-rc.13

### Patch Changes

- feat(cli): add @guren/plugin-vercel and remove legacy deploy vercel target
  fix(create-app,orm,cli): fix blog blueprint SQLite support and DX issues
  fix(create-app): comment out VITE_DEV_SERVER_URL in template .env
- Updated dependencies
  - @guren/server@1.0.0-rc.13

## 1.0.0-rc.12

### Patch Changes

- fix(server): use figlet importable-fonts for bundled builds
- Updated dependencies
  - @guren/server@1.0.0-rc.12

## 1.0.0-rc.11

### Patch Changes

- fix(ci): upgrade to Node 24 for npm OIDC trusted publishing
- Updated dependencies
  - @guren/server@1.0.0-rc.11

## 1.0.0-rc.10

### Patch Changes

- Align all packages to rc.10.
- Updated dependencies
  - @guren/server@1.0.0-rc.10

## 1.0.0-rc.9

### Patch Changes

- Align all packages to rc.9.
- Updated dependencies
  - @guren/server@1.0.0-rc.9

## 1.0.0-rc.8

### Major Changes

- v1.0 Release Candidate

  New subsystems: OAuth, MySQL adapter, typed broadcasting, OpenAPI generation,
  production error pages, request ID/logging middleware, plugin test harness,
  API-only and worker starter kits.

  DX: Golden path standardization, doctor autofixes, CLI consistency,
  upgrade productization, security defaults.

  Quality: Playwright E2E, CI matrix, nightly canary, benchmarks,
  smoke tests for all starter kits.

  Docs: Task-completion guides (en/ja), plugin authoring guide,
  deployment recipes (Docker, Fly.io, VPS, serverless).

  Governance: API stability tiers, deprecation policy, SemVer guidance,
  RFC process, release cadence, issue triage SLAs.

### Patch Changes

- Updated dependencies
  - @guren/server@1.0.0-rc.8

## 0.2.0-alpha.7

### Patch Changes

- Fix the project created with the `create-guren-app` command so it can start successfully.

## 0.2.0-alpha.6

### Minor Changes

- Added SSR support, ORM relationships, pagination, and authentication enhancements.

## 0.1.1-alpha.5

### Patch Changes

- Ensure dev asset server resolves and serves Inertia client chunks so the scaffold works in dev.

## 0.1.1-alpha.4

### Patch Changes

- Fixed registerDevAssets to resolve the bundled Inertia client via @guren/inertia-client/app, rebuilt @guren/server, and confirmed the scaffolded app now loads without blank-screen 404s.

## 0.1.1-alpha.3

### Patch Changes

- The release build runs build:create-app so the CLI binary is bundled.

## 0.1.1-alpha.2

### Patch Changes

- Updated the scaffolded app template so new projects pull in the freshly published prerelease.

## 0.1.1-alpha.1

### Patch Changes

- Pinned dependencies to specific versions for consistency across packages

## 0.1.1-alpha.0

### Patch Changes

- 7f52ba4: Add open-source metadata, licensing, and community docs to prepare the packages for an initial public release.
- first release
