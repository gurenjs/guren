/**
 * Relation graph over the OKF docs bundle (RFC 0005).
 *
 * A pure join of `scanDocs()` and `runDocsCheck()` output; generated spec views
 * additionally gain derivation edges from `SPEC_VIEWS[].sources`, the same
 * descriptor the drift gate uses. `buildDocsGraph` does no filesystem access;
 * `loadDocsGraph` is the one filesystem pass shared by every consumer.
 */
import { posix } from 'node:path'
import { scanDocs, type DocRef } from './docs-index'
import { resolveDocLink, runDocsCheck } from './docs-check'
import { matchesGlob } from './glob-match'
import type { CheckResult, CheckStatus } from './check-result'
import { SPEC_VIEWS } from './spec-generate'
import { SPEC_DIR } from './spec-artifact'
import { acceptanceIdEntity, acceptanceTestsLoader, type AcceptanceTestRef } from './docs-acceptance'
import { readAllBoards } from './board/store'
import { ParseCache } from './parse-cache'
import { isUnreadable, modelSection } from './plan/app-state'

export interface DocsGraphNode {
  /** Doc path, `entity:<Name>`, `test:<acceptance id>`, a board file, or a code path/label. */
  id: string
  kind: 'doc' | 'entity' | 'code' | 'test' | 'board'
  label: string
  /** OKF `type`, doc nodes only — the viewer colors by it. */
  docType?: string
}

export interface DocsGraphEdge {
  from: string
  to: string
  /**
   * governs = frontmatter declaration, links = body markdown link, derives = spec-view source,
   * verifies = a test carrying an acceptance id a doc cites, or whose id names an entity (RFC 0030 §7),
   * names = an event-storming board with a note linked to the entity's model (RFC 0044 §3).
   */
  relation: 'governs' | 'links' | 'derives' | 'verifies' | 'names'
  /** The verdict `runDocsCheck` recorded for this relation; for `names`, whether the model exists (`warn` when not). */
  verdict: CheckStatus
}

export interface DocsGraph {
  nodes: DocsGraphNode[]
  edges: DocsGraphEdge[]
  /** What the graph could not read (`docs/boards` or a board file), so its nodes may be short; absent when nothing. */
  unread?: string[]
}

/** Display label for a path node; a trailing slash is not a segment. */
function basename(path: string): string {
  return posix.basename(path.replace(/\/$/, '')) || path
}

/**
 * The verdict `runDocsCheck` recorded under `key`. A key with no result is a
 * pass: the checker only emits per-link entries for problems.
 */
function verdictOf(byKey: Map<string, CheckResult>, key: string): CheckStatus {
  return byKey.get(key)?.status ?? 'pass'
}

/** A board as the graph draws it: its file, its title, and the models its notes link to. */
export interface DocsGraphBoard {
  file: string
  title: string
  /** Each model link once (name and module), with whether the app has it by `board:status`'s rule. */
  models: Array<{ name: string; module?: string; exists: boolean }>
}

export interface DocsGraphBoards {
  boards: DocsGraphBoard[]
  /** Why `docs/boards` or a board file, or the models a link is judged against, could not be read. */
  unread: string[]
}

/**
 * `tests` are the acceptance ids test titles carry; a cited id no test carries is still a node.
 * No edge joins a board and a plan: neither file records the other (RFC 0041 §3).
 */
export function buildDocsGraph(refs: DocRef[], checks: CheckResult[], tests: AcceptanceTestRef[] = [], boards: DocsGraphBoards = { boards: [], unread: [] }): DocsGraph {
  const byKey = new Map(checks.map((check) => [check.key, check]))
  const nodes: DocsGraphNode[] = []
  const edges: DocsGraphEdge[] = []
  const seen = new Set<string>()

  const addNode = (node: DocsGraphNode): void => {
    if (!seen.has(node.id)) {
      nodes.push(node)
      seen.add(node.id)
    }
  }

  for (const ref of refs) {
    addNode({
      id: ref.path,
      kind: 'doc',
      label: ref.title ?? basename(ref.path),
      docType: ref.type,
    })
  }
  // Before the relations: a doc linking to a board file would otherwise make it a `code` node.
  for (const board of boards.boards) addNode({ id: board.file, kind: 'board', label: board.title })

  const docPaths = new Set(refs.map((ref) => ref.path))
  // One node per model whatever its spelling, as `check --docs` judges `entities` case-insensitively:
  // documents, boards and the viewer's open plans all converge on the first spelling drawn.
  const entityIds = new Map<string, string>()
  const entityId = (name: string): string => {
    const key = name.toLowerCase()
    const known = entityIds.get(key)
    if (known !== undefined) return known
    const id = `entity:${name}`
    entityIds.set(key, id)
    addNode({ id, kind: 'entity', label: name })
    return id
  }

  for (const ref of refs) {
    for (const entity of ref.entities) {
      const id = entityId(entity)
      edges.push({
        from: ref.path,
        to: id,
        relation: 'governs',
        verdict: verdictOf(byKey, `docs-entity:${ref.path}:${entity}`),
      })
    }

    for (const target of ref.related) {
      addNode({ id: target, kind: 'code', label: basename(target) })
      edges.push({
        from: ref.path,
        to: target,
        relation: 'governs',
        verdict: verdictOf(byKey, `docs-related:${ref.path}:${target}`),
      })
    }

    for (const target of ref.links) {
      // Anything that is not another scanned doc becomes a code node keyed by
      // its resolved app-root path, so links from different docs share it.
      const id = resolveDocLink(ref.path, target) ?? target
      if (!docPaths.has(id)) addNode({ id, kind: 'code', label: basename(target) })
      edges.push({
        from: ref.path,
        to: id,
        relation: 'links',
        verdict: verdictOf(byKey, `docs-link:${ref.path}:${target}`),
      })
    }
  }

  // Edges run test → doc, reading "this test verifies that document's rule".
  const entityNames = nodes.filter((node) => node.kind === 'entity').map((node) => node.label)
  const carried = new Set(tests.map((test) => test.id))
  const testIds = new Set([...carried, ...refs.flatMap((ref) => ref.citations)])
  for (const id of [...testIds].sort()) {
    const node = `test:${id}`
    addNode({ id: node, kind: 'test', label: id })
    for (const ref of refs) {
      if (!ref.citations.includes(id)) continue
      edges.push({ from: node, to: ref.path, relation: 'verifies', verdict: verdictOf(byKey, `docs-cites:${ref.path}:${id}`) })
    }
    const entity = acceptanceIdEntity(id, entityNames)
    if (entity !== undefined) {
      const verdict = carried.has(id) ? verdictOf(byKey, `docs-uncited-test:${id}`) : 'warn'
      edges.push({ from: node, to: entityId(entity), relation: 'verifies', verdict })
    }
  }

  // Advisory, as a board is: a link the app lacks is a `warn`, never a `fail`. A board's edge to
  // an entity carries the worst verdict of the links behind it.
  for (const board of boards.boards) {
    const verdicts = new Map<string, CheckStatus>()
    for (const model of board.models) {
      const id = entityId(model.name)
      verdicts.set(id, verdicts.get(id) === 'warn' || !model.exists ? 'warn' : 'pass')
    }
    for (const [id, verdict] of verdicts) edges.push({ from: board.file, to: id, relation: 'names', verdict })
  }

  // Only the app-root bundle carries these: spec:generate writes to
  // <root>/docs/spec.
  for (const view of SPEC_VIEWS) {
    const specPath = `${SPEC_DIR}/${view.fileName}`
    if (!docPaths.has(specPath)) continue
    // Several patterns can share a label (a root and a module schema are both
    // `db/schema.ts` to a reader), so the node set dedupes them.
    for (const { label } of view.sources) {
      addNode({ id: label, kind: 'code', label: basename(label) })
      if (!edges.some((edge) => edge.from === label && edge.to === specPath)) {
        edges.push({ from: label, to: specPath, relation: 'derives', verdict: 'pass' })
      }
    }
  }

  return { nodes, edges, ...(boards.unread.length > 0 ? { unread: boards.unread } : {}) }
}

export interface LoadedDocsGraph {
  refs: DocRef[]
  checks: CheckResult[]
  /** Empty unless some doc cites an id: the test tree is read only then. */
  tests: AcceptanceTestRef[]
  graph: DocsGraph
}

/**
 * The boards under `docs/boards/` with the models their notes link to, each judged as
 * `board:status` judges a model link: a model of that exact name in the link's module (the root
 * without one). What would not read is reported, never read as no board; the models are read only
 * once some note links one.
 */
export async function loadDocsGraphBoards(cwd: string, cache = new ParseCache()): Promise<DocsGraphBoards> {
  const unread: string[] = []
  const readings = await readAllBoards(cwd).catch((error: unknown) => {
    unread.push(error instanceof Error ? error.message : String(error))
    return []
  })
  const linked = readings.flatMap((reading) => {
    if (!('board' in reading)) {
      unread.push(reading.unreadable)
      return []
    }
    const links = new Map<string, { name: string; module?: string }>()
    for (const note of reading.board.notes) {
      if (note.link?.kind !== 'model') continue
      links.set(`${note.link.module ?? ''}\0${note.link.name}`, { name: note.link.name, ...(note.link.module === undefined ? {} : { module: note.link.module }) })
    }
    return [{ file: reading.file, title: reading.board.title, links: [...links.values()] }]
  })
  const models = linked.some((board) => board.links.length > 0) ? await modelSection(cwd, cache) : []
  if (isUnreadable(models)) unread.push(`The models could not be read, so no model link is judged present: ${models.unreadable}`)
  const has = (link: { name: string; module?: string }): boolean =>
    !isUnreadable(models) && models.some((model) => model.name === link.name && model.module === (link.module ?? null))
  return { boards: linked.map(({ file, title, links }) => ({ file, title, models: links.map((link) => ({ ...link, exists: has(link) })) })), unread }
}

/** One filesystem pass behind every graph consumer. Tests are read only once a doc cites an id. */
export async function loadDocsGraph(cwd: string): Promise<LoadedDocsGraph> {
  const refs = await scanDocs(cwd)
  const tests = acceptanceTestsLoader(cwd, refs)
  const cache = new ParseCache()
  const [checks, boards] = await Promise.all([runDocsCheck({ cwd, refs, tests, cache }), loadDocsGraphBoards(cwd, cache)])
  const carried = await tests()
  return { refs, checks, tests: carried, graph: buildDocsGraph(refs, checks, carried, boards) }
}

export interface DocsGraphReportOptions {
  cwd?: string
  /** Narrow to the neighborhood of one model entity (case-insensitive). */
  entity?: string
  /** Narrow to the neighborhood of one app-root-relative path. */
  path?: string
}

export interface DocsGraphQuery {
  entity?: string
  path?: string
}

export interface DocsGraphReport extends DocsGraph {
  /** Echo of the narrowing request; absent when the whole graph was asked for. */
  query?: DocsGraphQuery
  /** The node ids the query matched, empty when nothing did (or no query). */
  focus: string[]
}

/**
 * Whether a query path names this node. Exact ids and directory nodes match
 * literally; glob nodes go through the matcher `check --docs` uses; and a
 * derivation-source node matches when a `SPEC_VIEWS` pattern carrying its label
 * accepts the path — the label alone cannot say which files feed a view
 * (module schemas all collapse to `db/schema.ts`).
 */
function nodeMatchesPath(
  node: DocsGraphNode,
  path: string,
  derivedLabels: ReadonlySet<string>,
): boolean {
  if (node.id === path || node.id === `${path}/`) return true
  if (derivedLabels.has(node.id)) return true
  if (node.id.includes('*')) return matchesGlob(path, node.id)
  return path.startsWith(node.id.endsWith('/') ? node.id : `${node.id}/`)
}

/**
 * The docs relation graph, optionally narrowed to one node's neighborhood —
 * the entry behind `guren docs:graph` and the MCP tool. Narrowing answers the
 * impact question: which documents govern this path or entity, and which spec
 * views regenerate from it.
 */
export async function buildDocsGraphReport(
  options: DocsGraphReportOptions = {},
): Promise<DocsGraphReport> {
  const cwd = options.cwd ?? process.cwd()
  const entity = options.entity?.trim() || undefined
  const path = options.path?.trim() || undefined
  if (entity !== undefined && path !== undefined) {
    throw new Error('Narrow by either entity or path, not both.')
  }

  const { graph } = await loadDocsGraph(cwd)
  const { nodes, edges } = graph
  // What would not read can hide any neighbourhood, so a narrowed report carries it too.
  const unread = graph.unread ? { unread: graph.unread } : {}
  if (entity === undefined && path === undefined) {
    return { focus: [], nodes, edges, ...unread }
  }

  const focusIds = new Set<string>()
  if (entity !== undefined) {
    const wanted = entity.toLowerCase()
    for (const node of nodes) {
      if (node.kind === 'entity' && node.label.toLowerCase() === wanted) focusIds.add(node.id)
    }
  } else if (path !== undefined) {
    const target = posix.normalize(path.replace(/\\/g, '/'))
    const derivedLabels = new Set(
      SPEC_VIEWS.flatMap((view) => view.sources)
        .filter((source) => source.pattern.test(target))
        .map((source) => source.label),
    )
    for (const node of nodes) {
      if (node.kind !== 'entity' && nodeMatchesPath(node, target, derivedLabels)) {
        focusIds.add(node.id)
      }
    }
  }

  const query = entity !== undefined ? { entity } : { path }
  if (focusIds.size === 0) {
    return { query, focus: [], nodes: [], edges: [], ...unread }
  }
  const keptEdges = edges.filter((edge) => focusIds.has(edge.from) || focusIds.has(edge.to))
  const keptIds = new Set(focusIds)
  for (const edge of keptEdges) {
    keptIds.add(edge.from)
    keptIds.add(edge.to)
  }

  return {
    query,
    focus: [...focusIds],
    nodes: nodes.filter((node) => keptIds.has(node.id)),
    edges: keptEdges,
    ...unread,
  }
}

const VERDICT_GLYPH: Record<Exclude<CheckStatus, 'pass'>, string> = { warn: 'warn', fail: 'FAIL' }

const KIND_TITLES: Array<[DocsGraphNode['kind'], string]> = [
  ['doc', 'Documents'],
  ['board', 'Boards'],
  ['entity', 'Entities'],
  ['test', 'Tests'],
  ['code', 'Code'],
]

/** Human-readable rendering, mirroring `guren context`'s markdown style. */
export function renderDocsGraphMarkdown(report: DocsGraphReport): string {
  const lines: string[] = ['# Docs Graph', '']
  const requested = report.query?.entity ?? report.query?.path
  const notRead = report.unread ? [`## Not read (${report.unread.length})`, ...report.unread.map((reason) => `- ${reason}`), ''] : []

  if (report.focus.length > 0) {
    lines.push(`Neighborhood of: ${report.focus.join(', ')}`, '')
  }
  if (report.nodes.length === 0) {
    lines.push(
      requested === undefined
        ? 'No OKF documents found under docs/.'
        : `Nothing in the docs graph references "${requested}".`,
      '',
      ...notRead,
    )
    return lines.join('\n')
  }

  for (const [kind, title] of KIND_TITLES) {
    const nodes = report.nodes.filter((node) => node.kind === kind)
    if (nodes.length === 0) continue
    lines.push(`## ${title} (${nodes.length})`)
    for (const node of nodes) {
      const type = node.docType ? ` (${node.docType})` : ''
      lines.push(`- ${node.id}${(node.kind === 'doc' || node.kind === 'board') && node.label !== node.id ? ` — ${node.label}` : ''}${type}`)
    }
    lines.push('')
  }

  lines.push(`## Relations (${report.edges.length})`)
  for (const edge of report.edges) {
    const verdict = edge.verdict === 'pass' ? '' : ` [${VERDICT_GLYPH[edge.verdict]}]`
    lines.push(`- ${edge.from} —${edge.relation}→ ${edge.to}${verdict}`)
  }
  lines.push('')
  lines.push(...notRead)

  return lines.join('\n')
}
