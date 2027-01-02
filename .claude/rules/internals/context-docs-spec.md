---
paths:
  - "packages/cli/src/context.ts"
  - "packages/cli/src/entity-context.ts"
  - "packages/cli/src/docs-index.ts"
  - "packages/cli/src/docs-frontmatter.ts"
  - "packages/cli/src/docs-links.ts"
  - "packages/cli/src/docs-check.ts"
  - "packages/cli/src/docs-config.ts"
  - "packages/cli/src/i18n-types.ts"
  - "packages/cli/src/i18n-check.ts"
  - "packages/cli/src/make-adr.ts"
  - "packages/cli/src/spec-generate.ts"
  - "packages/cli/src/spec-check.ts"
  - "packages/cli/src/docs-acceptance.ts"
  - "packages/cli/src/docs-viewer-page/**"
  - "packages/cli/src/marker-blocks.ts"
  - "packages/cli/src/guidelines.ts"
  - "packages/cli/src/model-list.ts"
  - "packages/cli/src/model-parser.ts"
  - "packages/cli/src/docs-graph.ts"
  - "packages/cli/src/docs-viewer*.ts"
  - "packages/cli/src/docs-render.ts"
  - "packages/cli/src/spec-*.ts"
  - "packages/cli/src/make-lesson.ts"
  - "packages/cli/src/lesson-*.ts"
  - "packages/cli/src/commands/graph.ts"
  - "packages/cli/tests/docs-*.test.ts"
  - "packages/cli/tests/spec-*.test.ts"
  - "packages/cli/tests/*lesson*.test.ts"
  - "packages/cli/tests/context*.test.ts"
---

# Context, docs graph, spec views, lessons, i18n

## Commands

- `bunx guren context`: Project context map (markdown); routes from the introspected app, `--no-introspect` for the routes file
- `bunx guren context --json`: Project context map (JSON)
- `bunx guren context User`: Entity-centric bundle: model, routes, pages, resource, policy, linked docs (--module to disambiguate, "app" = root)
- `bunx guren docs:graph`: OKF docs relation graph (--entity/--path narrows; --json for agents); each event-storming board under docs/boards/ is a `board` node with a `names` edge to each model a note links to, `warn` where the link names no model `board:status` would find (exact name and module, `modelSection()`), one entity node per name whatever the spelling (documents, boards and the viewer's open plans alike), and a board file, `docs/boards` or the models that would not read listed as the graph's `unread` (RFC 0044 §3, `loadDocsGraphBoards()`); no edge joins a board and a plan
- `bunx guren model:list`: List models with relationships
- `bunx guren model:list --format json`: Models as JSON
- `bunx guren check --docs`: Doc-link checks only: OKF frontmatter (type/entities/related) + body markdown links + @docs tags + `(AC-…)` citations against test titles (advisory warns; exits non-zero on failures)
- `bunx guren check --spec`: Spec drift checks only: docs/spec/ vs regenerated views (exits non-zero on failures)
- `bunx guren check --i18n`: Translation catalog checks only: lang/<locale> key parity + interpolation placeholders (exits non-zero on failures)
- `bunx guren spec:generate`: Generate spec views (er/domain/screens/modules/events) into docs/spec/ — deterministic, committed, drift-gated
- `bunx guren guidelines`: Auto-generate project-specific coding guidelines
- `bunx guren guidelines -o .claude/rules/project-guidelines.md`: Write to file
- `bunx guren make:adr "Billing cycle is end-of-month"`: Numbered ADR under docs/adr with linkable frontmatter (entities/related)
- `bunx guren make:lesson "Load a comment through its post" --entity Comment --from 412`: Numbered lesson under docs/lessons (RFC 0040 §11): one `rule:` line (the title without --rule), `status: draft` until a person merges it as stable, `entities`/`paths`/`source` (`--from <commit|pr>`, `--kind`)/`review` (six months on); `guren context <Entity>` prints a stable lesson's rule under Lessons, and `check --docs` fails a missing or past-160-character rule and an `enforcedBy: <file>#<name>` the file does not hold, and warns on a passed `review` date or a deprecated lesson with no `supersededBy`; `--enforced-by <file>#<name>` writes `enforcedBy` (refused on what `check --docs` would fail) and, with `--from <commit>`, `reproduced` (`lesson-reproduce.ts`): the test file laid over exports of the commit and its parent (`exportRevisions()`, the audit's export), codegen then `bun test` in each, `true` only for a case titled `[<name>]` failing at the parent and passing at the commit, `false` when it passes at the parent, `not-run` for anything else (failing at both, no such case, a pull request, an install the export refuses, `--no-reproduce`), with `reproducedBecause`

## Files

- `packages/cli/src/context.ts`: AI agent: project context map generation
- `packages/cli/src/entity-context.ts`: AI agent: entity-centric context bundles (`guren context <Entity>`, RFC 0004)
- `packages/cli/src/docs-index.ts`: AI agent: docs/ scanning (DocRef, entity index, `@docs` tags); facade over the parsers below
- `packages/cli/src/docs-frontmatter.ts`: AI agent: the YAML-subset frontmatter parser (OKF fields)
- `packages/cli/src/docs-links.ts`: AI agent: markdown link scanning shared by check, graph, and renderer
- `packages/cli/src/docs-check.ts`: AI agent: doc-link validation (`guren check --docs`)
- `packages/cli/src/docs-config.ts`: `config/docs.ts`, optional: the frontmatter `status` values `docs-check.ts` accepts beside the OKF ones (`statuses`), for a project whose other documentation tool owns them. A file that does not load, or names any other key, is a `docs-config` warn and lists nothing. A `type: lesson` document ignores it, since `standingLessonRule()` hands its rule to an agent only at `stable`. `change:lane` reads the file as a `gate-input`
- `packages/cli/src/i18n-types.ts`: AI agent: typed translation keys (`.guren/translations.gen.ts` from `lang/`)
- `packages/cli/src/i18n-check.ts`: AI agent: translation catalog checks (`guren check --i18n`)
- `packages/cli/src/make-adr.ts`: AI agent: numbered ADR scaffolding (`make:adr`)
- `packages/cli/src/spec-generate.ts`: AI agent: spec view orchestration (`spec:generate`, RFC 0004). Reads the routes file only, never the introspected app: the views are committed, and `guren gate` and the edit hook regenerate them in process, which must give the same bytes whether or not the run introspects (RFC 0026 Part 2d)
- `packages/cli/src/spec-check.ts`: AI agent: spec drift gate (`guren check --spec`)
- `packages/cli/src/docs-acceptance.ts`: The acceptance-id half of the docs graph (RFC 0030 §7): `(AC-…)` citations in a doc body, `[AC-…]` in test sources (`bracketedTokens()`, the scan `plan:verify` selects files by), both judged by `isAcceptanceId()` from `plan/acceptance-status.ts`, and the rules heading `check --docs` and `plan:close` share. `docs:graph` draws `test` nodes with `verifies` edges to the citing docs and to the one entity the id leads with (`acceptanceIdEntity()`: a documented entity's class or collection name, as written or kebab-cased, as whole dash-separated segments, the longest winning, so a task-named `AC-meetups-host-1` reaches `Meetup`); `check --docs` warns, advisory so no gate counts it, on a citation no test carries, a test its entity's docs skip (grouped by that same entity, so the graph edge and the verdict agree), and an uncited rule. The test tree is read only once some doc cites an id, through one `acceptanceTestsLoader()` the graph and the check share
- `packages/cli/src/docs-viewer-page/`: The docs viewer's page (RFC 0005) as TypeScript, typed against `DocsViewerData` and the open-plan types; `model.ts` is the pure graph (test grouping, the viewer-only open-plan nodes) its tests import. `src/page-bundle.ts`, shared with the plan page, bundles `main.ts` into one classic script inside `index.html`; the build writes `assets/docs-viewer/index.html` (gitignored), and `docsViewerShell()` composes it from source when run from source, which is what the server and `web/scripts/prerender-docs-viewer.ts` read. Imports from outside the directory are types, which `tests/docs-viewer-page.test.ts` holds by the bundle's module list
- `packages/cli/src/marker-blocks.ts`: The one reading and writing of `<!-- guren:<name> … -->` generated blocks in a markdown document, shared by `plan:close` (`guren:plan`) and `browser:map` (`guren:browser`): `readMarkedLines()` reports an unclosed, duplicated or fenced marker, or a fence that never closes, as a problem the caller refuses on, and `spliceMarkedBlock()` is the one placement rule (replace, else the end of the named `## ` section, else a new section). The problem texts are pinned by `tests/plan-close-docs.test.ts`
- `packages/cli/src/guidelines.ts`: AI agent: dynamic guidelines generation
- `packages/cli/src/model-list.ts`: AI agent: model introspection
- `packages/cli/src/model-parser.ts`: AI agent: Babel AST model parsing
