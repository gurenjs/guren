import { discoverSideEffectFiles, SIDE_EFFECT_DIRS, type SideEffectKind } from './discovery'
import { scanEventFlow, type EventFlow, type EventFlowOwner, type SideEffectTarget } from './event-flow'
import { ParseCache } from './parse-cache'
import { readSourceClassIdentities, withoutSourceTwins } from './source-class-identities'
import { escapeMarkdownTableCell } from './docs-links'
import { compareStrings, mermaidToken, specHeader, type SpecArtifact } from './spec-artifact'

const FILE_NAME = 'events.md'
const KIND_LABEL: Record<SideEffectKind, string> = { event: 'Event', listener: 'Listener', job: 'Job', mail: 'Mail', notification: 'Notification' }

/**
 * What a reader looks the call up by: a controller's action, a job or listener by its class
 * (so the flowchart chains `dispatch → job → send`), any other class member, else the file.
 */
function ownerLabel(owner: EventFlowOwner): string {
  if (owner.kind === 'job' || owner.kind === 'listener') return owner.className
  if (owner.className && owner.member) return `${owner.className}.${owner.member}`
  return owner.className ?? owner.file
}

function targetKey(target: { kind: string; file: string; className: string }): string {
  return `${target.kind}\0${target.file}\0${target.className}`
}

/** One flowchart node per thing: a job or listener owner is the same node as that class as a target. */
function ownerKey(owner: EventFlowOwner): string {
  if (owner.kind === 'job' || owner.kind === 'listener') return targetKey(owner)
  return `${owner.kind}\0${owner.file}\0${ownerLabel(owner)}`
}

function sortedUnique(values: Iterable<string>): string[] {
  return [...new Set(values)].sort(compareStrings)
}

/** Source-derived names, so a string-named member's `|` cannot open a column. */
function cell(values: string[]): string {
  return values.length === 0 ? '—' : escapeMarkdownTableCell(values.map((value) => `\`${value}\``).join(', '))
}

/**
 * The event flow view (RFC 0044 §3): per module, each event with what emits, broadcasts and
 * listens to it, then what dispatches or sends each job, mail and notification, and one
 * Mermaid flowchart of the whole app. Read from source alone, as every view is, so the gate
 * and the edit hook regenerate the same bytes. No line number is written, so an edit above a
 * call does not move the view.
 */
export async function generateEventsSpec(cwd: string): Promise<SpecArtifact> {
  // A source tree the reader cannot walk (`routes` a file, an unreadable directory) degrades the view, as screens.md does.
  return readEventsSpec(cwd).catch((error: unknown) => ({
    fileName: FILE_NAME,
    content: '',
    degraded: `event flow failed to read: ${error instanceof Error ? error.message : String(error)}`,
  }))
}

async function readEventsSpec(cwd: string): Promise<SpecArtifact> {
  const kinds = Object.keys(SIDE_EFFECT_DIRS) as SideEffectKind[]
  const found = await Promise.all(kinds.map(async (kind) => withoutSourceTwins(await readSourceClassIdentities(cwd, (root) => discoverSideEffectFiles(root, kind))).kept
    .map((identity) => ({ kind, file: identity.file, className: identity.className, module: identity.module }))))
  const targets = found.flat()
  const { flow } = await scanEventFlow(cwd, new ParseCache(), targets.map(({ kind, file, className }) => ({ kind, file, className })))

  const lines = specHeader('Event Flow', 'Events, listeners, jobs, mail and notifications, and what causes each, grouped by module.')
  lines.push(
    'What each event, job, mail and notification is caused by, read from the source: a controller action by its class and action, a job or listener by its class, any other call by its class and member, else its file.',
    '',
  )
  if (targets.length > 0) lines.push(...moduleSections(targets, flow), '## Flow', '', ...flowchart(targets, flow), '')
  else if (flow.unread.length === 0 && flow.unparsed.length === 0) lines.push('No events, listeners, jobs, mail or notifications found.', '')
  lines.push(...notRead(flow))

  return { fileName: FILE_NAME, content: lines.join('\n') }
}

type Target = SideEffectTarget & { module: string | null }

function moduleSections(targets: Target[], flow: EventFlow): string[] {
  const causes = new Map<string, Map<string, string[]>>()
  const add = (target: SideEffectTarget, column: string, value: string): void => {
    const columns = causes.get(targetKey(target)) ?? new Map<string, string[]>()
    columns.set(column, [...(columns.get(column) ?? []), value])
    causes.set(targetKey(target), columns)
  }
  for (const site of flow.sites) {
    if (site.form === 'listen') continue
    add(site.target, site.form === 'broadcast' ? 'broadcast' : 'cause', ownerLabel(site.owner))
  }
  for (const listen of flow.listens) add(listen.event, 'listener', listen.listener.className)
  const of = (target: SideEffectTarget, column: string): string[] => sortedUnique(causes.get(targetKey(target))?.get(column) ?? [])
  const paired = new Set(flow.listens.map((listen) => targetKey(listen.listener)))

  const lines: string[] = []
  const modules = [...new Set(targets.map((target) => target.module))].sort((a, b) => (a === null ? -1 : b === null ? 1 : compareStrings(a, b)))
  for (const module of modules) {
    const inModule = targets.filter((target) => target.module === module).sort((a, b) => compareStrings(a.className, b.className) || compareStrings(a.file, b.file))
    lines.push(`## ${module === null ? 'Application' : `Module: ${module}`}`, '')
    const events = inModule.filter((target) => target.kind === 'event')
    if (events.length > 0) {
      lines.push('| Event | Emitted by | Broadcast by | Listened to by |', '|---|---|---|---|')
      for (const event of events) lines.push(`| \`${event.className}\` | ${cell(of(event, 'cause'))} | ${cell(of(event, 'broadcast'))} | ${cell(of(event, 'listener'))} |`)
      lines.push('')
    }
    const sent = inModule.filter((target) => target.kind === 'job' || target.kind === 'mail' || target.kind === 'notification')
    if (sent.length > 0) {
      lines.push('| Class | Kind | Dispatched or sent by |', '|---|---|---|')
      for (const target of sent) lines.push(`| \`${target.className}\` | ${KIND_LABEL[target.kind]} | ${cell(of(target, 'cause'))} |`)
      lines.push('')
    }
    const unpaired = inModule.filter((target) => target.kind === 'listener' && !paired.has(targetKey(target))).map((listener) => listener.className)
    if (unpaired.length > 0) lines.push(`Listeners paired with no event: ${cell(unpaired)}.`, '')
  }
  return lines
}

/**
 * Sources, events, listeners and what they send; a broadcast is dotted. A node is keyed by what
 * it is (kind, file, class), never by its label alone, so two classes of one name stay apart;
 * ids are given in key order, a suffix where two keys tokenize alike, so the bytes never follow
 * discovery order.
 */
function flowchart(targets: Target[], flow: EventFlow): string[] {
  const labels = new Map<string, string>(targets.map((target) => [targetKey(target), target.className]))
  const edges: Array<[string, string, string]> = []
  for (const site of flow.sites) {
    if (site.form === 'listen') continue
    labels.set(ownerKey(site.owner), ownerLabel(site.owner))
    edges.push([ownerKey(site.owner), site.form === 'broadcast' ? '-.->|broadcast|' : '-->', targetKey(site.target)])
  }
  for (const listen of flow.listens) edges.push([targetKey(listen.event), '-->', targetKey(listen.listener)])

  const ids = new Map<string, string>()
  const taken = new Set<string>()
  for (const key of [...labels.keys()].sort(compareStrings)) {
    // Prefixed, as spec-modules.ts does: a class named `end` or `graph` is a Mermaid keyword.
    const base = `n_${mermaidToken(labels.get(key)!)}`
    let id = base
    for (let suffix = 2; taken.has(id); suffix += 1) id = `${base}_${suffix}`
    taken.add(id)
    ids.set(key, id)
  }
  const nodes = [...ids].map(([key, id]) => `  ${id}["${labels.get(key)!.replace(/"/g, '#quot;')}"]`).sort(compareStrings)
  const arrows = sortedUnique(edges.flatMap(([from, arrow, to]) => (ids.has(from) && ids.has(to) ? [`  ${ids.get(from)!} ${arrow} ${ids.get(to)!}`] : [])))
  return ['```mermaid', 'flowchart LR', ...nodes, ...arrows, '```']
}

function notRead(flow: EventFlow): string[] {
  const unread = sortedUnique(flow.unread.map((entry) => `${entry.form} in ${ownerLabel(entry.owner)}`))
  const unparsed = sortedUnique(flow.unparsed)
  if (unread.length === 0 && unparsed.length === 0) return []
  return [
    '## Not read',
    '',
    'A call the reader could not follow to a class, and files it could not parse. What they cause is missing above.',
    '',
    ...unread.map((entry) => `- ${entry}`),
    ...unparsed.map((file) => `- \`${file}\` did not parse`),
    '',
  ]
}
