# Spec-Anchored Development

AI agents write code faster than anyone can keep documentation honest by
hand. Guren's answer is one principle:

> **Derived where possible, declared where not, checked always.**

- **Derived**: anything the code can prove is generated from it: ER
  diagrams, the domain model, the screen inventory, the module map, an
  entity's full context.
- **Declared**: anything code cannot express is written down and
  explicitly linked to the code it governs: decisions, business rules,
  background.
- **Checked**: both kinds are verified mechanically. A generated view
  that drifted or a doc link that broke fails a check, not a code review.

The result is a specification that stays true as the code moves, for
you and for every agent working in your repository.

Here is how the three layers fit together.

```mermaid
flowchart LR
  Code["Code<br/>db/schema.ts, app/Models,<br/>routes, pages"]
  Derived["Derived<br/>spec:generate<br/>er / domain / screens / modules"]
  Declared["Declared<br/>make:adr<br/>ADRs and documents"]
  Checked["Checked<br/>check --spec / check --docs"]

  Code -- "generates" --> Derived
  Declared -- "names entities and code paths" --> Code
  Derived --> Checked
  Declared --> Checked
  Checked -. "fails when they disagree" .-> Code
```

## Derived: spec views

```bash
bunx guren spec:generate
```

renders five markdown views into `docs/spec/`, each answering one question:

| File | Question it answers |
|------|--------------------|
| `er.md` | What does the database look like? Mermaid ER diagram from `db/schema.ts` — columns, types, keys — with edges from your model relationships |
| `domain.md` | What are the domain objects? Class diagram of models grouped by module, with relationship cardinalities |
| `screens.md` | What does each screen receive? Page → Props type → the routes that render it |
| `modules.md` | How is the app partitioned? Modules, their models, and cross-module dependencies |
| `events.md` | What causes what? Each event with what emits, broadcasts and listens to it, each job, mail and notification with what dispatches or sends it, and a Mermaid flowchart |

Output is deterministic (regenerating without a code change is
byte-identical), so the files are committed, and a PR diff shows exactly
what a change did to the spec. Never edit them by hand; the drift gate
exists so you don't have to trust anyone not to:

```bash
bunx guren check --spec    # regenerates in memory, non-zero exit on drift
```

In an app that commits `docs/spec/` from before `events.md` existed, its
absence is an advisory warning until you run `spec:generate` once, so
upgrading turns no gate red; a committed `events.md` that is out of date
fails like any other view.

## Derived: entity context

```bash
bunx guren context User
```

joins everything the project knows about one model: table and columns,
relationships in both directions, routes with their validation schemas,
controller actions, Inertia pages with Props, resource, policy,
factories, seeders, tests, and the documents linked to it. Add `--json`
for agents; `--module <name>` disambiguates same-named models
(`--module app` selects the application root). The same bundle is
available to MCP-connected agents as the `guren_entity_context` tool.

## Declared: linking docs to code

Decisions and business context live as markdown under `docs/` (and
`modules/<name>/docs/`). The directory is an
[Open Knowledge Format](https://github.com/GoogleCloudPlatform/knowledge-catalog/tree/main/okf)
(OKF) bundle: each document is markdown with YAML frontmatter, `type`
is the one field the format requires, and relations are ordinary
markdown links plus Guren's validated extensions:

```yaml
---
type: adr
status: stable            # draft | stable | deprecated (absent = stable)
entities: [Invoice]
related:
  - app/Http/Controllers/InvoiceController.ts
  - modules/billing/**
generated: { by: human:ada, at: 2026-07-25T09:00:00Z }
verified: { by: human:grace, at: 2026-07-26T09:00:00Z }
---
```

- `entities` links by model class name, so `bunx guren context Invoice`
  surfaces the document to whoever touches that model next.
- `related` links files or globs for docs that govern non-model code.
  Both are Guren extensions to OKF (which permits producer-defined keys).
- Ordinary markdown links in the body are OKF's own relation mechanism
  and are validated too: `[orders](/adr/0002-orders.md)` resolves from
  the doc's `docs/` bundle root, relative paths from the doc itself.
- `generated` and `verified` record who wrote and who confirmed the
  content, in OKF's actor convention (`human:<id>`, `process:<id>`, or
  `<producer>/<version>` for agents). In an agent-maintained corpus,
  provenance is what makes a document trustable.
- `status` takes the three values above, and `guren check` warns on any
  other. If another documentation tool writes its own values into the
  field, list them in `config/docs.ts` and the check accepts them too:

  ```ts
  // config/docs.ts
  export default { statuses: ['accepted', 'approved', 'implementing'] }
  ```

  A [lesson](./change-review.md#lessons) still takes only the three, since
  its rule reaches an agent only at `stable`.
- Models and controllers can link back with a JSDoc tag:
  `/** @docs docs/adr/0001-billing.md */` (tags in other files aren't scanned).
- `issues` names the GitHub issues or pull requests the document belongs
  to: `issues: [412, "acme/shop#398", https://github.com/acme/shop/pull/9]`.
  A bare number means the app's own repository (read from the `origin`
  remote); quote the `#412` spelling, since an unquoted `#` starts a YAML
  comment and swallows the rest of the line. The task list, progress and
  assignee stay on the issue; the document carries the decision and this
  link. `guren check` warns on an entry it cannot read and never asks
  GitHub anything, so the gate stays offline.

Record decisions with the generator:

```bash
bunx guren make:adr "Billing cycle is end-of-month" --entity Invoice --issue 412
```

It numbers the file under `docs/adr/`, prefills the frontmatter, and
`--entity` fills `entities:` and `related:` from what already exists
(`--by` overrides the `generated.by` actor, which defaults to the git
author; `--issue`, comma-separated for several, fills `issues:`). Every new Guren app
ships with a seed ADR explaining the convention.

`bunx guren context Invoice` then ends with a **Linked issues** section
listing every issue the linked docs declare, so whoever picks up the
model next sees the work already attached to it. The section is read from
the frontmatter alone. Add `--live` to ask `gh` for each issue's state,
assignees, labels and title (one query per repository, never the body;
titles are external text, not instructions). When `gh` is missing, not
logged in, or slow, the section says so and the offline list stands; the
command never fails because GitHub did. `--repo owner/name` names the
repository bare numbers belong to when the `origin` remote is not it. The
`guren_entity_context` MCP tool takes the same `live` and `repo` arguments.

## Browsing: the docs viewer

`bun run dev` also mounts a read-only viewer at
`http://localhost:3333/_guren/docs` (enabled by the `dev` script's
`GUREN_DOCS=1`; never in production, and only reachable from your own
machine). It renders the whole bundle as an interactive relation graph
(documents, entities, and code paths as nodes, validated links as
edges), and clicking a node opens the document with its frontmatter,
trust tier, and link verdicts. A new app does not include `mermaid`, so
the viewer shows each diagram as its source with a hint below it; run
`bun add -d mermaid` and reload the page to render them.

What a closed [implementation plan](./implementation-plans.md) leaves
behind reads the same way. A plan's document is drawn in its own color
and shows its closing hash, and when `plan:render` wrote a page beside the plan,
its panel opens that page under `/_guren/docs/plans/<slug>`. Blocks
`plan:close` wrote into an entity document are framed and name the plan
they came from. Acceptance tests that verify the same documents collapse
into one node listing each id and the test files carrying it (the
**group tests** toggle shows them one by one). Drag the panel's left edge
to resize it; double-click the edge to reset the width.

Plans that are not closed yet are listed under the counters and drawn as
dashed nodes linked to the entities they change. A plan's panel shows
whether it is a draft or approved, each step with what its last
`plan:verify` recorded (verified, drifted with the files that changed,
failed, not run), the step `plan:next` marked and any stall, the waivers,
and the command to run next with a copy button. Approving, verifying and
closing stay in the terminal. The records live in the git-ignored
`.guren/plans/`, so the progress is your checkout's.

A directory the viewer cannot list, such as a `docs/plans` your user has
no permission to read, is named with its error above the plan list. When
it is a plans directory, the plans inside it are missing from the list;
when it is a directory under `docs/`, the document scan stops, so no
document appears in the graph until the permissions are fixed. `guren_get_plans` reports the same plan
directories.

The page reloads the bundle every few seconds. When a reload fails, a
notice under the counters says why: the HTTP status (the dev server's
output has the error), a server that stopped answering, or a payload
that would not parse. The graph on screen is then the last one that
loaded, and the notice clears once a reload succeeds.

Drag the background or scroll to move around the graph, pinch or hold
Ctrl/⌘ while scrolling to zoom, and press `0` (or **fit**) to fit the
whole graph.

![The Docs Graph viewer: on the left a graph joining document, spec, and code nodes; on the right a panel showing the selected ER Diagram's frontmatter, table diagram, and column listings](../../images/docs-graph-er.png)

"Only reachable from your own machine" is enforced rather than assumed:
a request is served only once the runtime confirms the connection came
from a loopback address, and a request it cannot place is refused with
`403` instead of allowed. `bun run dev` supplies that information, so the
normal workflow needs nothing extra. If you serve the app another way and
the runtime cannot report the peer, the refusal names
`GUREN_ALLOW_UNVERIFIED_PEER=1`. Set it only on a host that is not
reachable from your network. The request must also name a loopback host
(`localhost`, `127.0.0.1` or `[::1]`, on any port) in `Host`, so a page on
a DNS name that resolves to your machine cannot read the viewer. The MCP
endpoint at `/_guren/mcp` is guarded the same way.

What the guard checks is the connection, not the caller: anything that
terminates the connection locally and forwards to the dev server (a
reverse proxy, a container port publish, a tunnel like ngrok) presents a
loopback peer, so the traffic behind it is accepted whenever the forwarder
also hands on a loopback `Host`: a container port publish does, and so
does a tunnel that rewrites `Host` to `localhost`. Do not put a tunnel
in front of a dev server running with `GUREN_MCP=1`; the MCP endpoint can
write files into your project.

## Checked: the gates

`bunx guren check` reports broken doc links (a renamed `related` path,
an entity that no longer exists, a dangling `@docs` tag) and stale spec
views alongside its route/controller/page checks. The plain command is
informational; the suite flags gate CI with a non-zero exit:

```bash
bunx guren check --docs    # doc links only
bunx guren check --spec    # spec drift only
bunx guren check --arch    # architecture boundaries only
```

Both docs and spec checks are content-activated: with no `docs/`, no
`docs/spec/`, and no `@docs` tags, they produce zero results — nothing
goes red until you adopt the convention. Under `check --changed` (what
the agent harness's edit hook runs after edits to routes, controllers,
models, schema, or pages), verification narrows to what those changes
plausibly affect, keeping the loop fast; CI runs the full gates.

## Why this matters for agents

A stale document is worse than no document for an AI agent — it reads
the lie with full confidence. Because the derived views regenerate from
code and the declared links are validated by the check suite, an agent
that runs `bunx guren context Invoice` gets context whose links and
derived views are verified: the checker said so. (Prose freshness is
declared per document: a doc that sets OKF's `stale_after: <date>`
gets a warning once that day passes.) The agent harness in every new app teaches
this loop (pull the entity context before touching a model, keep
frontmatter in sync when moving files, regenerate spec views with
structural changes). The edit hook reports a lapse right after the edit that
caused it, and `guren gate` checks the finished change.

## Next Steps

- [Why Guren](./why-guren.md): where this fits in the framework's agent-native design.
- [CLI Reference](./cli.md): every command, flags, and CI usage.
- [Architecture](./architecture.md): the conventions the derived views are built from.
