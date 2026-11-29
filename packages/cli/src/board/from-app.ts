/**
 * A board seeded from the code's event flow (RFC 0044 §3, `board:new --from-app`): an `event`
 * note per event, a `command` note per action that causes something and per job, a `reaction`
 * per listener, an `external` per mail and notification, an arrow per pair the flow shows and a
 * section per module, every note linked. A call owned by any other class (a service, a
 * provider) has no note, as it has no graph node. `seedBoardFromFlow()` is pure.
 */

import { CliError } from '../cli-error'
import { moduleNameFromRelPath } from '../discovery'
import { readSideEffectTargets, scanEventFlow, type EventFlow, type EventFlowForm, type EventFlowOwner, type EventFlowUnread, type ModuleSideEffectTarget } from '../event-flow'
import { ParseCache } from '../parse-cache'
import { layerGraph } from '../plan/flow'
import { BOARD_MAX_ARROWS, BOARD_MAX_NOTES, BOARD_MAX_SECTIONS, type BoardNoteKind } from './geometry'
import { placeLayeredSection } from './place'
import { compareIds, emptyBoard, type Board, type BoardArrow, type BoardLink, type BoardNote } from './schema'

/** The `--module` value naming the project root, as `guren context --module app` takes it. */
export const ROOT_MODULE = 'app'

export interface SeedBoardOptions {
  title: string
  locale: string
  /** A module's name, `app` for the root; every module when absent. */
  module?: string
  /** An event's class name: that event, what causes it, its listeners and what they send. */
  event?: string
}

export type SeedBoardResult =
  | { board: Board }
  | { refused: string }

const NOTE_KIND: Record<ModuleSideEffectTarget['kind'] | 'action', BoardNoteKind> = {
  action: 'command',
  job: 'command',
  event: 'event',
  listener: 'reaction',
  mail: 'external',
  notification: 'external',
}
/** Left to right within one layer of the flow. */
const KIND_ORDER: BoardNoteKind[] = ['command', 'event', 'reaction', 'external']
const QUEUED: ReadonlySet<EventFlowForm> = new Set(['dispatch', 'schedule'])

interface Node {
  key: string
  kind: ModuleSideEffectTarget['kind'] | 'action'
  name: string
  module: string | null
}

function targetKey(target: Pick<ModuleSideEffectTarget, 'kind' | 'file' | 'className'>): string {
  return `${target.kind}\0${target.file}\0${target.className}`
}

/** The node an owner is: a controller's action, or the job or listener class it sits in. */
function ownerNode(owner: EventFlowOwner): Node | undefined {
  if (owner.kind === 'job' || owner.kind === 'listener') {
    return { key: targetKey({ kind: owner.kind, file: owner.file, className: owner.className }), kind: owner.kind, name: owner.className, module: moduleNameFromRelPath(owner.file) }
  }
  if (owner.kind !== 'controller') return undefined
  const name = `${owner.className}.${owner.member}`
  const module = moduleNameFromRelPath(owner.file)
  return { key: `action\0${module ?? ''}\0${name}`, kind: 'action', name, module }
}

/** Lowercase words joined by `_`, as a board id is spelled, cut at a word (else anywhere) to `max` characters. */
function idOf(name: string, max: number): string {
  const words = name.replace(/([a-z0-9])([A-Z])/gu, '$1_$2').replace(/([A-Z])([A-Z][a-z])/gu, '$1_$2').replace(/[^A-Za-z0-9]+/gu, '_').replace(/^_+|_+$/gu, '').toLowerCase()
  const lead = /^[a-z]/u.test(words) ? words : `n_${words}`
  if (lead.length <= max) return lead.length >= 2 ? lead : `${lead}_n`
  const atWord = lead.slice(0, max + 1).replace(/_[^_]*$/u, '').replace(/_+$/u, '')
  return atWord.length >= 2 && atWord.length <= max ? atWord : lead.slice(0, max).replace(/_+$/u, '')
}

/**
 * An id: the name's, else (taken, or a name every object inherits, which the schema refuses)
 * the name cut shorter with the first free `_<n>`.
 */
function uniqueId(name: string, taken: ReadonlySet<string>): string {
  const whole = idOf(name, 32)
  if (!taken.has(whole) && !(whole in Object.prototype)) return whole
  const base = idOf(name, 28)
  for (let n = 2; ; n += 1) if (!taken.has(`${base}_${n}`)) return `${base}_${n}`
}

function sectionName(module: string | null): string {
  return module === null ? ROOT_MODULE : `module_${module}`
}

function compareNodes(a: Node, b: Node): number {
  return KIND_ORDER.indexOf(NOTE_KIND[a.kind]) - KIND_ORDER.indexOf(NOTE_KIND[b.kind]) || compareIds(a.name, b.name) || compareIds(a.key, b.key)
}

export function seedBoardFromFlow(targets: readonly ModuleSideEffectTarget[], flow: EventFlow, options: SeedBoardOptions): SeedBoardResult {
  const nodes = new Map<string, Node>()
  for (const target of targets) nodes.set(targetKey(target), { key: targetKey(target), kind: target.kind, name: target.className, module: target.module })

  const edges = new Map<string, { from: string; to: string; queued: boolean }>()
  const addEdge = (from: string, to: string, queued: boolean): void => {
    const key = `${from}\0${to}`
    const known = edges.get(key)
    // One call that waits makes the arrow synchronous; it is async only when every call queues.
    edges.set(key, { from, to, queued: (known?.queued ?? true) && queued })
  }
  for (const site of flow.sites) {
    if (site.form === 'listen') continue
    const to = targetKey(site.target)
    const owner = ownerNode(site.owner)
    if (!owner || !nodes.has(to) || owner.key === to) continue
    if (owner.kind === 'action') nodes.set(owner.key, owner)
    else if (!nodes.has(owner.key)) continue
    addEdge(owner.key, to, QUEUED.has(site.form))
  }
  for (const listen of flow.listens) {
    const from = targetKey(listen.event)
    const to = targetKey(listen.listener)
    if (nodes.has(from) && nodes.has(to)) addEdge(from, to, false)
  }

  let kept = new Set(nodes.keys())
  if (options.event !== undefined) {
    const events = [...nodes.values()].filter((node) => node.kind === 'event' && node.name === options.event && inModule(node, options.module))
    if (events.length === 0) return { refused: `No event named ${options.event}${options.module === undefined ? '' : ` in ${options.module}`} was found in the code.` }
    const chosenEvents = new Set(events.map((event) => event.key))
    const all = [...edges.values()]
    const listeners = new Set(all.filter((edge) => chosenEvents.has(edge.from)).map((edge) => edge.to))
    kept = new Set([
      ...chosenEvents,
      ...listeners,
      ...all.filter((edge) => chosenEvents.has(edge.to)).map((edge) => edge.from),
      ...all.filter((edge) => listeners.has(edge.from)).map((edge) => edge.to),
    ])
  }
  if (options.module !== undefined) kept = new Set([...kept].filter((key) => inModule(nodes.get(key)!, options.module)))
  if (options.module !== undefined && kept.size === 0) return { refused: `Nothing in ${options.module} emits, listens, dispatches or sends.` }

  const chosen = [...kept].map((key) => nodes.get(key)!).sort(compareNodes)
  const arrows = [...edges.values()].filter((edge) => kept.has(edge.from) && kept.has(edge.to))
  const modules = [...new Set(chosen.map((node) => node.module))].sort((a, b) => (a === null ? -1 : b === null ? 1 : compareIds(a, b)))
  const over = [
    chosen.length > BOARD_MAX_NOTES ? `${chosen.length} notes (at most ${BOARD_MAX_NOTES})` : undefined,
    arrows.length > BOARD_MAX_ARROWS ? `${arrows.length} arrows (at most ${BOARD_MAX_ARROWS})` : undefined,
    modules.length > BOARD_MAX_SECTIONS ? `${modules.length} sections (at most ${BOARD_MAX_SECTIONS})` : undefined,
  ].filter((part) => part !== undefined)
  if (over.length > 0) return { refused: `The code's event flow is too large for one board: ${over.join(', ')}. Narrow it with --module <name> or --event <Class>.` }

  const ids = new Map<string, string>()
  const taken = new Set<string>()
  for (const node of chosen) {
    const id = uniqueId(node.name, taken)
    taken.add(id)
    ids.set(node.key, id)
  }

  const boardArrows: BoardArrow[] = arrows.map((edge) => ({ from: ids.get(edge.from)!, to: ids.get(edge.to)!, ...(edge.queued ? { kind: 'async' as const } : {}) }))
  const order = [...taken].sort(compareIds)
  const entered = new Set(boardArrows.map((arrow) => arrow.to))
  const { column } = layerGraph([...order.filter((id) => !entered.has(id)), ...order.filter((id) => entered.has(id))], boardArrows)

  const board = emptyBoard(options.title, options.locale)
  const sectionIds = new Set<string>()
  for (const module of modules) {
    const id = uniqueId(sectionName(module), sectionIds)
    sectionIds.add(id)
    const layers = new Map<number, BoardNote[]>()
    for (const node of chosen.filter((candidate) => candidate.module === module)) {
      const id = ids.get(node.key)!
      const at = column.get(id) ?? 0
      layers.set(at, [...(layers.get(at) ?? []), noteOf(node, id)])
    }
    const ordered = [...layers.entries()].sort(([a], [b]) => a - b).map(([, notes]) => notes)
    if (!placeLayeredSection(board, { id, title: module ?? 'Application' }, ordered)) {
      return { refused: `The code's event flow does not fit on one board's canvas. Narrow it with --module <name> or --event <Class>.` }
    }
  }
  board.arrows = boardArrows
  return { board }
}

export interface SeededBoard {
  board: Board
  /** Calls the reader could not follow to a class, whose arrows the board may miss. */
  unread: EventFlowUnread[]
  /** Files that did not parse, whose calls are missing. */
  unparsed: string[]
}

/** The application's source read (nothing imported) and seeded; a refusal or an unreadable source is a `CliError`. */
export async function seedBoardFromApp(appRoot: string, options: SeedBoardOptions): Promise<SeededBoard> {
  const read = await readSideEffectTargets(appRoot)
    .then(async (targets) => ({ targets, flow: (await scanEventFlow(appRoot, new ParseCache(), targets)).flow }))
    .catch((error: unknown) => { throw new CliError(`The code's event flow could not be read: ${error instanceof Error ? error.message : String(error)}`) })
  const seeded = seedBoardFromFlow(read.targets, read.flow, options)
  if ('refused' in seeded) throw new CliError(seeded.refused)
  return { board: seeded.board, unread: read.flow.unread, unparsed: read.flow.unparsed }
}

function inModule(node: Node, module: string | undefined): boolean {
  return module === undefined || (module === ROOT_MODULE ? node.module === null : node.module === module)
}

function noteOf(node: Node, id: string): BoardNote {
  const link: BoardLink = { kind: node.kind, name: node.name, ...(node.module === null ? {} : { module: node.module }) }
  return { id, kind: NOTE_KIND[node.kind], text: node.name, x: 0, y: 0, link }
}
