# RFC: The Event Flow: Reading It From the Code and Planning It

**Author:** Guren contributors
**Date:** 2026-11-29
**Status:** Accepted (2026-11-29; the deciding maintainer explicitly approved the
proposal and shortened the standard discussion period before implementation.
The open questions are decided in the milestones that reach them; once M4
landed, the two no milestone reached were deferred, 2026-12-01.)

## Problem

RFC 0041 gave Guren a board on which a team storms the events of a domain
before it plans. Two things it needed were left to this RFC, because each
touches a rule that had to be designed first (RFC 0041, Later work). A third
came from its open questions.

1. **Guren cannot say what triggers what.** The Application Graph (RFC 0032)
   has eight node kinds (`GRAPH_KINDS` in
   `packages/cli/src/application-graph.ts`) and seven relations
   (`GRAPH_RELATIONS`), and none of them is an event, a listener, a job, a mail
   or a notification. The one reader that looks at those classes,
   `packages/cli/src/plan/side-effect-uses.ts`, records which *files* use a
   class, never the class or member the use sits in, and never pairs an event
   with its listener. So a board's arrows are checked against nothing, and
   `board:status` resolves an `event` link by class name alone
   (`packages/cli/src/board/status.ts`).
2. **A plan cannot state the event flow.** A side effect carries a required
   prose `trigger` (`PlanSideEffectSchema` in
   `packages/cli/src/plan/schema.ts`) that nothing reads but the rendered page.
   A flow has no `event` node kind (`PLAN_FLOW_NODE_KINDS`), and
   `buildPlanPrompt()` tells the agent so: "an event appears as the job or the
   external system that follows it" (`packages/cli/src/plan/prompt.ts`). A
   behaviour has no expectation that can assert a dispatch
   (`AcceptanceSchema.expect` holds status, redirect, inertia, errors and
   database), so an added side effect is closed by the acceptance recorded at
   approval or by a waiver (`planElementsWithoutBehaviour()` in
   `packages/cli/src/plan/reach.ts`), never by a test. An `alter` of a side
   effect has no readable property at all and stays `unjudged`.
3. **A board has no place in the docs graph.** `docs:graph` draws docs,
   entities, code and tests, and a board is none of them.

`examples/blog` shows the size of the gap, measured on `main` at `23bca1b9`:

- `PostController.store()` emits `PostCreated` and calls
  `broadcastEvent(new PostsChanged())`. `update()` broadcasts `PostsChanged`
  and `PostUpdated`, and `destroy()` broadcasts `PostsChanged`.
- `ProcessNewPostJob` emits `PostCreated` too, though nothing dispatches the
  job. In the auth module, `LoginController` emits an event and
  `RegisterController` and `ForgotPasswordController` dispatch mail jobs.
- `EventServiceProvider.boot()` registers `LogUserLogin` with
  `events.listen()` and runs `SendNewPostNotification` from an inline
  `events.on(PostCreated, …)` handler, which bypasses the listener's
  `shouldQueue = true`.
- `SendNewPostNotification` declares `static event = PostCreated`, then calls
  `notifications.sendNow()` and `broadcast()`.
- The mails are functions (`sendWelcomeMail()`, called from
  `SendWelcomeEmailJob`), not classes.

Today the graph shows none of this, `side-effect-uses.ts` reports only the
files that use these classes, and a plan that adds another event can say how
it is triggered only in prose.

## Proposed Solution

The design has three parts, shipped in this order (see Phasing): one reader
of the event flow, the features that read it (the Application Graph, a spec
view, the board and the docs graph), and the plan's vocabulary for the flow.

### 1. One reader of the event flow

`packages/cli/src/event-flow.ts` reads every call site that dispatches, sends
or registers an event-flow class, and records each one with where it sits:

```ts
interface EventFlowSite {
  form: 'emit' | 'broadcast' | 'listen' | 'dispatch' | 'schedule' | 'send'
  strength: 'use' | 'unproven' | 'mention' // the split side-effect-uses.ts makes today
  target: { kind: SideEffectKind; file: string; className: string }
  owner: SiteOwner                         // the class and member holding the call
  file: string
  line: number
}

type SiteOwner =
  | { kind: 'controller' | 'job' | 'listener'; file: string; className: string; member: string }
  | { kind: 'other'; file: string } // a provider, a service, a model, a route file
```

Beside the sites it records each listener's event, as `{ listener, event,
via: 'declared' | 'registered', file, line }`.

It keeps the resolution `side-effect-uses.ts` already has: imports followed
through barrels and namespaces, instances followed through scoped bindings,
and a mail module without a class named by its exported functions. It adds
what that reader lacks:

- **The enclosing member.** ~~A new `enclosingClassMember()` in `ast-walk.ts`
  names the class and member a node sits in~~ **Amended in implementation
  (M1a):** the reader's own walk keeps the class and member it is inside, since
  it already enters every class body and function to scope bindings, and a
  second walk per site would read each file again. A member is a method or a
  property, as `classActionMembers()` (`controller-methods.ts`) yields a
  controller's actions, so a site in `PostController.store` reads as the action
  the graph already names by `controller:<action>` evidence
  (`controllerActionSource()`).
- **The pairing of a listener with its event.** It is read from the
  listener's `static event` (`via: 'declared'`), whatever registers the
  listener, and from argument 0 of `on()`/`once()` when the handler constructs
  or calls a listener (`via: 'registered'`). The pair belongs to the listener
  whatever file the registration sits in. Because it comes from the class, a
  listener that `AutoDiscovery` registers is paired as any other. Whether it is
  *registered* stays the question `plan:status` asks (and reports as unread
  under `AutoDiscovery`, as `app-detail.ts` does today).
- **`broadcastEvent()`**, as `form: 'broadcast'`. It is kept apart from
  `emit` because `BroadcastManager` publishes to its driver and runs no
  listener.

~~`side-effect-uses.ts` becomes a view of these sites (files per target, with
its `use`/`unproven`/`mention` split read from `strength`), so `plan:status`'s
`wired` and everything below rest on one reading.~~ **Amended in
implementation (M1a):** the scanner moved to `event-flow.ts`, and
`scanEventFlow()` returns the per-file `uses` beside the sites from the same
pass, so `plan:status`'s `wired` and everything below rest on one reading. A
mention never becomes a site, so the split is kept as it was rather than read
from `strength`. `loadPlanAppState({ detail: true })` carries the sites as
`detail.eventFlow`. An `other` owner keeps the class and member when the call
sits in one (`EventServiceProvider.boot`).

A site is **unread** when its target is not a `new X(…)` or a class the
reader resolves (`this.events.emit(event)` with `event` a parameter), or when
its file does not parse. An unread site is kept with its file and line and
never guessed. **Amended in implementation (M1a):** a subject is read only
when it is a `new` or a literal, so a conditional or a spread is unread too.
A call is taken for an event-flow call only in the framework's own shape, by
arity (`emit(event)`, `queue.dispatch(Job, payload)`, `schedule.job(Job, payload)`,
`notifications.send(to, notification)`, any `broadcastEvent()`), so that
`socket.emit(name, data)` or `store.dispatch(action)` is not listed. A
listener's `static event` the reader cannot resolve is an unread `listen`, and
so is an `on()`/`once()` handler that runs an app listener for an event the
reader cannot name. A mail sent from a builder chain is not judged, nor is
`events.listen(L)` with `L` unresolved, which has the shape of
`server.listen(port)`. The scan runs whatever targets the app has, since an
event from a package is no less unread for that. A site whose owner is `other`
is **read**: the reader knows what it dispatches, only no graph node stands
for its file.

### 2. The event flow in the Application Graph

`GRAPH_KINDS` gains `event`, `listener`, `job`, `mail` and `notification`.
`GRAPH_RELATIONS` gains four:

| Relation | From | To | Read from |
| --- | --- | --- | --- |
| `emits` | controller, job, listener | event | `emit`, `emitParallel`, or `broadcastEvent` (evidence `form`) |
| `listensTo` | listener | event | `static event`, or an `on()`/`once()`/`listen()` registration (evidence `via`) |
| `dispatches` | controller, job, listener | job | `Job.dispatch()`, `dispatchAfter()`, `QueueManager.dispatch()`, `Schedule.job()` |
| `sends` | controller, job, listener | mail, notification | `Mail.send()`/`queue()`, a mail function, `NotificationManager.send*()` |

Nodes are named by `graphId(kind, file, className)`, as the controller and
model nodes are. **Amended in implementation (M1b):** the class name is the
file's, the name `plan:status` and `board:status` read a side effect by, so a
file that does not parse leaves its section partial rather than dropping its
node, and a source beside its emitted twin keeps the source, as
`import-resolution.ts` resolves an import. An edge from an action carries `source:
'controller:<action>'`, the convention `handles` and `renders` already use;
one from a job or listener names its member the same way. A `listensTo` edge
is keyed on the listener, so a registration in a provider gives one.

A site whose owner is `other` adds no edge and nothing else: it is read, so
it does not make a section partial, and it does not go to `unresolved`, whose
every entry `trust-boundary.ts` prints. The guide says that edges start at a
controller, job or listener. An unread site goes to `unresolved` and makes its
relation partial, through `unresolve()` in `application-graph-load.ts`, as
every other unread relation does.

**The schema moves to `schemaVersion: 2`.** Both enums are `z.enum` under
`schemaVersion: z.literal(1)`, the published
`assets/application-graph.schema.json` is pinned to them by
`tests/application-graph.test.ts`, and a consumer validating against it would
refuse the new values. The error form (`{ schemaVersion, error }`) moves with
it, in `application-graph-fresh.ts` and in `dev-center.ts`. The CLI is the
only producer, and its in-repository readers (`freshApplicationGraph()`, the
Dev Center page with its hard-coded kind options, `dev-mcp`) move in the same
release.

**Completeness is judged per consumer.** Two commands fail when a coverage
entry is short of `complete`: `guren graph` through `isCompleteGraph()`, and
`deps:exposure` through its own `graphComplete` in `dependency-exposure.ts`,
which exempts the inline-middleware gaps it can account for. Two other
consumers already name the sections they rest on: `browser:map`
(`BROWSER_MAP_SECTIONS`) and `change:policy` (`GRAPH_SECTIONS` in
`change/review-doc.ts`). ~~`isCompleteGraph(graph, sections)` takes that list,
and `deps:exposure` judges through it with the sections it reads, keeping its
exemption,~~ **Amended in implementation (M1b):** `deps:exposure` keeps its own
rule, since its exemption reads each section's reasons, and leaves out the
sections `withoutEventFlow()` in `application-graph.ts` names, in its verdict
and in the reasons it lists, so an event file that does not parse never fails
a dependency report. `guren graph` keeps judging every section, as its guide
documents.

**`deps:exposure` keeps its attribution.** Its reach from the server entry
stops at the files of graph nodes (`nodeFileSet`), and `routesByNode` gives a
relation it does not list no routes. Were the new nodes in that set, a package
imported only by a listener or a job would stop being attributed through the
provider that registers it and read `none-found`. `deps:exposure` therefore
builds `nodeFileSet` from the RFC 0032 kinds only. Attributing a job's imports
to the routes whose actions dispatch it is a later change, which these edges
make possible.

### 3. What else reads the event flow

**`docs/spec/events.md`**, a fifth view in `SPEC_VIEWS`: per module, a table
of each event with what emits it and what listens to it, and one Mermaid
flowchart from actions to events, listeners, jobs, mails and notifications.

- Like the other views it reads source only (`event-flow.ts` with no
  introspection), so it gives the same bytes in the gate and the edit hook.
- Its `SpecViewSource` patterns cover every file the reader scans (`app/`,
  `modules/*/app/`, `routes/`, `src/`), or `check --spec --changed` would skip
  it.
- A missing view is a failed check the gate counts (`runSpecCheck()`), and the
  gate does not regenerate views, so a view added outright would turn every
  application that commits `docs/spec/` red. Each entry of `SPEC_VIEWS` gains
  `required`. The four views stay `true`, and `events.md` ships `false`: its
  absence is a warning (`spec-view-missing:events.md`, advisory, with
  `fix: spec:generate`), while a present, stale `events.md` fails as the others
  do. It turns `true` in the next major of `@guren/cli`.

**Arrows on a board**, judged by `board:status`. It reads the application
through `loadPlanAppState({ detail: true })` and no graph, so arrows are read
from `detail.eventFlow` in that same reading. A route link reaches its action
through the route's `action` there. Each arrow between two notes whose links
resolve in the application is read as follows:

| Arrow | Present when the sites hold |
| --- | --- |
| command (action or route) → event | an `emit` or `broadcast` in that action |
| command → job, mail, notification | a `dispatch`, `schedule` or `send` in that action |
| event → reaction (listener) | the listener paired with that event |
| reaction (listener) → event, job, mail, notification | an `emit`, `dispatch` or `send` in the listener |
| event → job, mail, notification | a listener of the event that dispatches or sends it, named as `through <Listener>` |

**Amended in implementation (M2b):** a job is a source as a listener is (a
job's `handle()` emits, dispatches and sends), and a source's call to an event
counts `broadcast` as well as `emit`. `unknown` also covers a source whose own
file did not parse, an unread listener registration or an unparsed listener
file for an event arrow, and a link whose section would not read; a link the
app does not have is `unjudged`, even when the flow would not read, as is an
arrow from an unreadable app whose pair the table does not hold. A route's
action is matched to the controller of that name in any module, since a root
registrar may mount a module's controller.

An arrow is one of four states:

- `present`;
- `missing`;
- `unknown`: an unread site sits in the note's action or listener, or a link
  reads `unknown`;
- `unjudged`: a pair of kinds the table does not hold, or a note without a
  resolving link.

The report gains `arrows` under `BOARD_STATUS_REPORT_VERSION` 1, since an
addition does not bump it (`board/status.ts`), and `dev-center-board.ts`,
which accepts version 1 only, keeps reading it. The canvas draws a missing
arrow dashed. Like the note states, it is advisory: no command refuses on it.

**`board:new <title> --from-app [--module <name>] [--event <Class>]`** seeds a
board from the same reading:

- an `event` note per event;
- a `command` note per action that emits it (text `Controller.action`) and per
  job;
- a `reaction` note per listener;
- an `external` note per mail and notification;
- an arrow per pair, and a section per module.

Every note carries its link, and placement is `place.ts`'s. The board is
written as one document through `serializeBoard()`, not as operations, and is
refused past any board limit (500 notes, 100 sections, 2000 arrows in
`board/geometry.ts`) with the counts, naming `--module` and `--event`. The
command's description, which says it loads no application, says that
`--from-app` does.

**Amended in implementation (M2c):** `--from-app` reads the source and imports
nothing, as `events.md` does (the targets through `readSideEffectTargets()`,
shared with that view), so the description says it reads the source rather
than loads the application. Placement is a section per module laid out by the
flow's layers (`placeLayeredSection()` in `place.ts`), a layer a column on one
grid every section shares, so a cause sits left of what it causes across
modules; the layers are `board:show`'s own (`layerBoard()`), and sections that
no longer fit one above another start a column beside the first. An arrow is
async where every call behind it queues (`dispatch`, `schedule`, and a mail's
`queue()`, which the reader now marks `queued`). A call in a controller member
the controller scan does not count as an action (a private helper) gets no
note, since `board:status` would read its link missing; the command lists it. `--module app` names the project root, as
`guren context` does; `--event` keeps the event, what causes it, its listeners
and what they send. An event the code lacks, or a module with nothing in the
flow, refuses as a board past a limit does.

**A board in `docs:graph`.** The node kinds there are a TypeScript union
(`'doc' | 'entity' | 'code' | 'test'` in `docs-graph.ts`) with no
`schemaVersion`, printed raw by `docs:graph --json` and the dev MCP tool.

- `'board'` joins the union.
- A new relation `names` runs from a board to each entity a note links to by a
  `model` link. `links` means a markdown link in a body, so it is not reused.
  Every edge carries a `verdict`, and this one's is whether the entity exists.
- The docs viewer draws the node, as it draws its viewer-only `openplan`
  nodes.
- No edge joins a board and a plan: neither file records the other (RFC 0041
  §3), and this RFC keeps it so.

**Amended in implementation (M2d):** "whether the entity exists" is judged as
`board:status` judges a model link: a model of that exact name in the link's
module, the root without one (`modelSection()` in `plan/app-state.ts`, the
static scan), so the graph and the canvas badge agree. A link the app lacks is a
`warn`, never a `fail`, since a board fails nothing (RFC 0041). An entity is one
node whatever its spelling, for documents, boards and the viewer's open plans
alike, as `check --docs` judges `entities` case-insensitively; a board's edge
carries the worst verdict of the links behind it. A
board file that does not read, a `docs/boards` that will not list, and models
that will not read are reported as `unread` on the graph (and its markdown and
the viewer), never read as no board. The node's id is its file
(`docs/boards/<slug>.board.json`), so `--path` narrows to it; the viewer draws
it among the documents and names its models under "Names", and an entity lists
its boards under "On boards".

### 4. The plan states the event flow

**A side effect names what triggers it.** `PlanSideEffectSchema` gains
`triggeredBy`, a list of element ids, absent rather than empty. The prose
`trigger` stays required beside it: it carries the conditions an id cannot
("when the post is published, not saved as a draft"), and replacing it would
rename every plan that has a side effect.

| Kind | `triggeredBy` names |
| --- | --- |
| `event` | the actions, jobs and listeners that emit it |
| `listener` | exactly one event |
| `job`, `mail`, `notification` | the actions, jobs and listeners that dispatch or send it |

A §2 check (`plan:trigger-kind`) enforces the table.

The reference table holds this as follows:

- `PlanReferenceDefinition.expected` in `plan/references.ts` becomes a list of
  sections; every existing entry holds one.
- `sideEffect.triggeredBy` holds `['actions', 'sideEffects']`, and the kind
  check runs in `validate.ts` beside `FLOW_KIND_SECTIONS`.
- `null` stays only where it is today.
- `REFERENCE_CARRIES_BEHAVIOUR` and `REFERENCE_ORDERS_WORK` are total records,
  so the new field has an entry in both (it carries no behaviour; its order is
  below). `tests/plan-references.test.ts` fails until it does.

**`plan:status` reads it against the reader of §1.** Each id is a property of
the side effect:

- It matches when `detail.eventFlow` has a site of the matching form from that
  action (`Class.action`) or class to this one.
- It is built with `existenceMatch()`, so `restsOnReach()` still holds and
  reading the source lifts nothing on its own. A site found in the code shows
  the side effect is wired, never that it runs.
- With `triggeredBy` present, the side effect is `wired` once every planned
  trigger matches, rather than once any file uses the class, as
  `sideEffectMount()` judges today.
- An `alter` gains a readable property, so it is no longer `unjudged` and its
  readings are recorded at approval like any other `alter`.

**A behaviour can expect a side effect.** `AcceptanceSchema.expect` gains
`sideEffects: [{ element, times? }]`. The fields:

- `element` names an `event`, `job`, `mail` or `notification`. A listener is
  left out: under a faked event manager it never runs.
- `times` absent means at least once, and `times: 0` asserts it did not
  happen (a validation failure that must not dispatch).

The reference `acceptance.sideEffects` carries a behaviour from the behaviour
to the side effect, owner to target, as reach already runs. It reaches only
the side effects it names:

- `behaviourCanReach()` counts every element of a section that a carrying
  reference may name (`BEHAVIOUR_TARGETS` in `reach.ts`), because those are
  the elements a behaviour *could* reach. Were `sideEffects` in that set,
  every side effect of every plan would leave `planElementsWithoutBehaviour()`.
- That includes listeners, unasserted jobs and the side effects that
  approved version 1 and 2 plans accepted. They would stop lifting to
  `accepted`, and `plan:approve` would stop recording them.
- So `REFERENCE_CARRIES_BEHAVIOUR` becomes `Record<field, false | true |
  'named'>`, and `acceptance.sideEffects` is `'named'`.
  - `behaviourReach()` walks `true` and `'named'` alike.
  - `BEHAVIOUR_TARGETS` keeps only the entries that are `=== true`, so the
    new field adds no section to it.
- A side effect no behaviour asserts stays in `planElementsWithoutBehaviour()`
  and is accepted at approval as it is today, in every plan version.

A verified step then lifts the side effects its behaviours assert, and a
listener is still closed by its approval or a waiver.

The remedy has to say so. `describeCloseBlockers()` (`plan/close-remedy.ts`)
offers a behaviour only where `behaviourCanReach()` holds, which it now never
does for a side effect no behaviour names. So for an `event`, `job`, `mail` or
`notification` it names `expect.sideEffects` on its own rule, ahead of
`plan:approve` and `plan:waive`, and a listener keeps today's remedies.

For that test to be writable, `TestApp` gains fakes:

- `fakeEvents()`, `fakeQueue()`, `fakeMail()`, `fakeNotifications()` and
  `fakeBroadcasts()`, on `TestApp.fromApp()` only, as `fakeAi()` is.
- `@guren/testing` has fakes for events (`fakeEvent()`), the queue
  (`fakeQueue()`) and mail (`fakeMail()`), none wired into `TestApp`, and none
  for notifications or broadcasts. `broadcastEvent()` publishes straight to the
  broadcast driver and never reaches the `EventManager`, so an event delivered
  by broadcast needs its own fake.
- They are not one container swap. `FakeQueueDriver` and `FakeMailTransport`
  are a driver and a transport, not the bound managers, and `Job.dispatch()`
  reads the `setQueueDriver()` pin before the binding, which it takes from the
  ambient default application (`queue/Job.ts`). Each method installs its fake
  where that subsystem resolves a dispatch, and restores what it replaced when
  the test ends. M3 starts by recording that place per subsystem.
- The `tests` step of `plan:scaffold` writes the fake before the request and
  the assertion after it.
- `plan:verify` fails a `tests` command whose carrying case never calls an
  assertion of the matching fake on the planned class, read by syntax as the
  route check reads requests (`scanTestCaseRequests()` in
  `test-requests.ts`). An event expectation is met by an assertion on either
  `fakeEvents()` or `fakeBroadcasts()`. A behaviour that asserts nothing it
  planned lifts nothing.

**Work is ordered by imports.** `REFERENCE_ORDERS_WORK` (`plan/tasks.ts`)
gives `sideEffect.triggeredBy` a direction that depends on the owner's kind:

- A listener imports its event, so the listener's task waits for the event's,
  as a reference reads.
- An action or job that emits an event imports it, so for every other kind
  the emitter's task waits for the side effect's. That reverses the
  reference, as `column.references` already does for a drop.
- Side effects are placed by class-name prefix (`decide()`), and one whose
  name leads to no model lands in Foundation, which never waits. A listener
  with `triggeredBy` that would land there is placed in its event's task
  instead, so it is never scaffolded before its event. An emitted side effect
  in Foundation is written first, which is the order its emitters need.

The scaffold writes nothing into an action for it (an action stub throws
`notImplemented` before any dispatch could run); its comment names the side
effects the action triggers, as it names the foreign keys a `fillable`
leaves out. A listener whose `triggeredBy` names an event in its own root is
written with `buildListenerSource(className, eventName)`, the argument
`SIDE_EFFECT_SOURCES` passes nothing to today. That source imports
`../Events/<Name>`, so a listener whose event sits in another root is written
without one, as now, and listed.

**A flow gains an `event` node.** `PLAN_FLOW_NODE_KINDS` gains `event`,
`FLOW_KIND_SECTIONS` maps it to `sideEffects` with the side effect's kind
checked, and the rendered page gives it a style. The page renders
`triggeredBy` and `expect.sideEffects` too, which `plan-page-drift.test.ts`
requires. `buildPlanPrompt()` drops the sentence that says a flow has no event
node, and its board section writes a note's arrows into `triggeredBy` as well
as into the prose `trigger`.

**These are plan version 3.** `PLAN_VERSION` becomes 3 and the version rule
becomes one table:

```ts
const VERSIONED_CONTENT = [
  { version: 2, holds: (plan) => hasAny(plan, ['providers', 'config', 'env', 'navigation']) },
  { version: 3, holds: (plan) => hasTriggers(plan) || hasEventNodes(plan) || hasExpectedSideEffects(plan) },
]
```

- `holdsSectionsOfItsVersion()` reads this table, and so do the revision's
  version move (`SECTIONS_ABSENT_WHEN_EMPTY` in `revision.ts`) and the
  versions `plan-revise.ts` accepts. The version moves up to the lowest one
  that holds the plan's content, and never down.
- `schema.ts` builds `planVersion` from `SUPPORTED_PLAN_VERSIONS`; the line
  that names `1` and `PLAN_VERSION` would refuse every version 2 plan once
  `PLAN_VERSION` is 3.
- A plan that uses none of it keeps its version and its hash, since no new
  field takes a default and `planDigest()` hashes `planVersion`.
- The producer prompt writes 3 into every new plan, as it wrote 2. Every
  object is a `strictObject`, so an older CLI refuses a version 3 plan; the
  version says why.

**Amended in implementation (M4a):** the schema, the version table and the
checks land first, and the readers follow (`plan:status` in M4b; the work
order, the scaffold and `plan:verify` in M4c). Until `plan:verify` checks that a
carrying test case calls the matching fake's assertion, `acceptance.sideEffects`
carries no behaviour (`false` in `REFERENCE_CARRIES_BEHAVIOUR`), so a verified
step lifts no side effect a behaviour merely names; the `'named'` value arrives
with that check. `sideEffect.triggeredBy` orders no work until M4c gives it its
direction. A behaviour that expects a listener is refused by a check of its
own, `plan:expected-side-effect`. The version rule is `VERSIONED_CONTENT` and
`versionFor()` in `plan/version.ts`, which the schema, `revision.ts` and
`plan-revise.ts` read, and `planVersion` is built from
`SUPPORTED_PLAN_VERSIONS`.

**Amended in implementation (M4b):** `plan:status` reads each trigger
through `readTriggers()` (`plan/trigger-status.ts`): a site of the form the
side effect takes from the action's `Class.action` or the class, in the
trigger's module, or for a listener a pairing with its event, read through
`event-flow-match.ts`, the matcher `board:status` reads a board's arrows by. A
listener's `static event` pairs it whatever registers it, so a listener is
wired only once its triggers match and something registers it for each planned
event (`registeredFor()`): an `on(event, …)` handler running it, or an
`events.listen()` of it where its `static event` is that event.
Any unparsed file leaves a missing pairing `unknown`, since an `on()`
registration may sit in any file. A trigger with no
such call is a `differ` that withholds the mount, as an unused validator does,
so the side effect reads `present` with a note rather than `drifted` while the
work is under way; a call the reader could not follow, or a file it could not
parse, leaves the trigger `unknown` and the mount unconfirmed. The remedy in
`describeCloseBlockers()` moves to M4c: until `acceptance.sideEffects` carries
a behaviour, naming `expect.sideEffects` would lift nothing.

**Amended in implementation (M4c):** M4c lands in two PRs: the work order and
the scaffold first, then the tests step, `plan:verify`, the `'named'` reach and
the close remedy. The direction is in the ordering loop of `derivePlanTasks()`
(`REFERENCE_ORDERS_WORK` holds `true`, and the loop reads the owner's kind). A
listener whose event the application does not declare and the step does not
write, or whose event sits in a module, is written without the import and
listed, and every scaffolded listener with `triggeredBy` lists its
registration, since a `static event` never registers it and `plan:status` holds
a listener at `present` until something does. A module's listener is never
moved into a root slice, and a module's side effect a root slice holds through
its triggers is left by that slice's scaffold rather than refusing it. When
either end of a trigger is dropped the edge reverses, so a class is removed
after what imports it. An added event, job, mail or notification that no intent
covers is placed in the task of its first trigger with work: its `wired` rests
on that trigger's call, and in a task the trigger's task waits for, its step
would stall. A listener imports an event only from a file at
`app/Events/<Name>` that exports it by name, and never under a name its own
file binds (its class, or `Listener`).

The second PR gives `acceptance.sideEffects` the value `'named'`. A mail
cannot be expected after all: `fakeMail()` records the `MailMessage` a
transport receives, and `Mail.send()` builds it before the class could be
recorded, so no assertion names the mail's class. `plan:expected-side-effect`
refuses a mail as it refuses a listener, and the close remedy keeps the
listener's remedies for it. The tests step binds each fake with `using` before
the request (`using events = (await ready()).fakeEvents()`) and writes the
assertion after it, importing the class from the root file that exports it by
name; anything else stays an `unwritten()` call. `plan:verify` reads the
assertions in `judgeBehaviourRequests()`, so the drift re-check and the red
runs of `change:evidence` hold to them too: an assertion of the opposite
polarity, or another count than `times`, meets nothing, and one whose class or
count is not spelled is reported apart. Only a `tests` command checks them, in a
case that requests the route: a `tests:fail` run may precede the class. An
entry with `times: 0` carries no reach, since its assertion passes before the
side effect exists, and an expectation sent behind an event or job the same
behaviour expects (`fakedUpstream()` in `plan/expected-side-effects.ts`) is a
warning and an `unwritten()` call, since a test faking the first runs nothing
that sends it, read against the kinds the test fakes, since a fake is
service-wide. An absence counts only on a fake bound before a request in the
case's own body and asserted after it, and a class only through an import of
the file it lives in. A record carries the side effects its `tests` run held
to assertions (`assertedSideEffects`), and only those lift, so a record a CLI
without the check wrote lifts none. The generated test primes CSRF before it
binds the fakes. The assertion tables are `FAKE_ASSERTIONS` in
`test-requests.ts`, pinned to the classes of `@guren/testing`.

### Package boundaries

Most of it is in `@guren/cli`: `event-flow.ts`, the graph readers, the spec
view, `board/status.ts`, `commands/board.ts`, `docs-graph.ts`, the docs
viewer, and the plan modules. `@guren/testing` gains the five `TestApp`
fakes, `fakeNotifications()` and `fakeBroadcasts()`, an additive minor.

`@guren/server` is unchanged by M1, M2 and M4: the board status route already
runs `board:status` as a child. M3 may change it. If a subsystem has no public
place to install a fake, the server gains an export in an additive minor, and
`@guren/testing`'s peer floor on it rises to that release. Nothing writes that
floor, so the M3 changeset raises it by hand. No new dependency.

### Phasing

| Milestone | Ships | Usable alone |
| --- | --- | --- |
| M1 | `event-flow.ts` (the scanner moved there), graph `schemaVersion: 2`, completeness per consumer | `guren graph` shows the event flow |
| M2 | `events.md`, arrows in `board:status` and on the canvas, `board:new --from-app`, boards in `docs:graph` | A board is checked against the code, or starts from it |
| M3 | The `TestApp` fakes, `fakeNotifications()` and `fakeBroadcasts()` | A test asserts a dispatch |
| M4 | Plan version 3: `triggeredBy`, `expect.sideEffects`, the `event` flow node, the ordering, the scaffold and the prompt | A plan states the flow and a test closes it |

M3 depends on nothing here and can ship first. M4 needs M1 and M3.

### Non-goals

- Tracing events at run time. Everything here is read from source.
- Queue topology (connections, queues, retries) and broadcasting channels.
  `channel-types.ts` already reads channels for the client.
- Checking listener registration order, or whether a queued listener is
  bypassed (as `examples/blog`'s inline `on()` handler bypasses
  `shouldQueue`).
- A board as a gate, or a plan that records its board.
- Removing the prose `trigger`.

## Alternatives Considered

**A separate event graph (`guren events`).** It would leave
`schemaVersion: 1` alone. But `browser:map` and `change:policy` already read
one graph with one snapshot, and an event edge starts at an action, which is a
node of that graph. Two graphs would mean two snapshots that can disagree
about the same file.

**Adding the enum values under `schemaVersion: 1`.** The published schema
would refuse them, and the version field exists to say this.

**`board:status` reading the graph.** The graph has the edges, but
`board:status` reads the application through `loadPlanAppState()`, and the
graph would add an introspection child beside that reading, two readings in
one report. Both read `event-flow.ts`, so the sites are the same either way.

**Letting a route's behaviour reach the events its action emits.** Reach would
run against the reference, from the action to the side effect. A test that
asserts a status cannot see a dispatch, so this would close side effects no
test asserts, the hazard `restsOnReach()` exists to prevent. The expected side
effect is the reference that carries one, in the direction reach already runs.

**`triggeredBy` as a full `match`.** It would lift a side effect on reading
the source alone, which is the same hazard.

**Treating a listener under `AutoDiscovery` as partial coverage.** That would
fail `guren graph` for such an application for good. The pair is read from the
listener's own `static event`, which `AutoDiscovery` itself reads.

**A `file` node for an emit from a service or provider.** It would give every
site an edge, but a node per file is a kind with no other use, and the graph's
nodes are things a route reaches (Open Question 2).

## Migration Path

Nothing breaks for an application that changes nothing:

- A version 1 or 2 plan reads, hashes and lifts as before: the new reference
  reaches only the side effects a behaviour names, and such plans name none.
- `triggeredBy`, `expect.sideEffects` and the `event` node exist only in
  plans that use them.
- `events.md` is a warning until it is generated.
- `deps:exposure` attributes as before.

One output changes shape: `guren graph --json` is `schemaVersion: 2`. A
consumer that switches on `kind` or `relation` sees new values, and one that
validates against the version 1 schema refuses the output. The guide
(`docs/*/guides/application-diagnostics.md`) says so. `board:status --json`
gains `arrows` within its version.

## Open Questions

1. ~~**Does `schemaVersion: 2` need a major of `@guren/cli`?** The repository's
   rule is breaking changes in majors. The version field exists so a consumer
   can refuse what it does not know, and the CLI is the only producer, which
   argues for a minor. A consumer that never checked the field would break
   silently.~~ **Resolved (M1b), a minor.** The deciding maintainer chose a
   minor of `@guren/cli`: the field is the signal, and the guide tells a
   consumer to check it before reading the rest.
2. ~~**An emit from a service class.** It is read but adds no edge, which leaves
   an application that dispatches from services with few edges and its board
   arrows `missing`. A `service` node kind for a class under `app/Services/`
   is the narrow alternative.~~ **Deferred to later work.** A `service` node
   kind is a new value of the graph's `kind`, so it would move the graph to
   `schemaVersion: 3` one release after version 2, and no application has
   asked for it yet. Until then, a site in a service is read and counted
   (`event-flow.ts` keeps it with an `other` owner), and a board arrow
   from a command whose action calls the service reads `missing`. The
   question is reopened by an RFC of its own when an application needs it.
3. ~~**Listeners and tests.** With events faked a listener never runs, so no
   behaviour can close one. A behaviour could instead run with real events and
   expect what the listener sends, which would need reach from the event to
   its listener.~~ **Deferred to later work.** A listener is closed by the
   approval that accepts it without a behaviour, or by a waiver, as before M4.
   What a listener sends can be expected by a behaviour in a test of its own
   that does not fake events (`fakedUpstream()` warns when one test would hold
   both), but that expectation reaches the sent class, not the listener. Reach
   from an event to its listener would need a test that runs listeners and a
   reference this RFC does not add.
5. ~~**How `--from-app` maps a job.** A job is written as a `command` note here,
   since it is work the system does; event storming practice is split between
   that and a `reaction`.~~ **Resolved in implementation (M2c), a `command`.**
   `board/from-app.ts` writes a job as a `command` note and a listener as a
   `reaction`, so the two stay apart on the board: a `reaction` is what
   handles an event, and a job is work the system is asked to do, whatever
   dispatched it. A board drawn by hand may still use a `reaction` for a job;
   `board:status` judges a note by its link, not its kind.
4. ~~**`times: 0` for a delayed job.** `dispatchAfter()` records a push the
   fake sees at once. Whether `times` counts pushes or runs has to be decided
   with M3.~~ **Resolved in implementation (M3), `times` counts pushes.**
   `fakeQueue()` records a delayed job when it is pushed, with its delay, and
   runs nothing, so a test asserts what the request queued. A run is the
   worker's, which no request-level test sees.
5. **How `--from-app` maps a job.** A job is written as a `command` note here,
   since it is work the system does; event storming practice is split between
   that and a `reaction`.
