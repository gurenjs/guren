import { discoverSideEffectFiles, SIDE_EFFECT_DIRS, type SideEffectKind } from './discovery'
import { scanEventFlow, type EventFlow, type EventFlowOwner, type SideEffectTarget } from './event-flow'
import { ParseCache } from './parse-cache'
import { readSourceClassIdentities } from './source-class-identities'
import { compareStrings, mermaidToken, specHeader, type SpecArtifact } from './spec-artifact'

const FILE_NAME = 'events.md'
const EMITTED = /\.[cm]?jsx?$/u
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

function targetKey(target: SideEffectTarget): string {
  return `${target.kind}\0${target.file}\0${target.className}`
}

function sortedUnique(values: Iterable<string>): string[] {
  return [...new Set(values)].sort(compareStrings)
}

function cell(values: string[]): string {
  return values.length === 0 ? '—' : values.map((value) => `\`${value}\``).join(', ')
}

/**
 * The event flow view (RFC 0044 §3): per module, each event with what emits, broadcasts and
 * listens to it, then what dispatches or sends each job, mail and notification, and one
 * Mermaid flowchart of the whole app. Read from source alone, as every view is, so the gate
 * and the edit hook regenerate the same bytes. No line number is written, so an edit above a
 * call does not move the view.
 */
export async function generateEventsSpec(cwd: string): Promise<SpecArtifact> {
  const kinds = Object.keys(SIDE_EFFECT_DIRS) as SideEffectKind[]
  const identities = await Promise.all(kinds.map(async (kind) => ({ kind, found: await readSourceClassIdentities(cwd, (root) => discoverSideEffectFiles(root, kind)) })))
  const seen = new Set<string>()
  // The source ahead of its emitted twin, as an import resolves, so one class is one row.
  const targets = identities
    .flatMap(({ kind, found }) => found.map((identity) => ({ kind, file: identity.file, className: identity.className, module: identity.module })))
    .sort((a, b) => Number(EMITTED.test(a.file)) - Number(EMITTED.test(b.file)))
    .filter((target) => {
      const base = `${target.kind}\0${target.file.replace(/\.[^./]+$/u, '')}`
      if (seen.has(base)) return false
      seen.add(base)
      return true
    })
  const { flow } = await scanEventFlow(cwd, new ParseCache(), targets.map(({ kind, file, className }) => ({ kind, file, className })))

  const lines = specHeader('Event Flow', 'Events, listeners, jobs, mail and notifications, and what causes each, grouped by module.')
  lines.push(
    'What each event, job, mail and notification is caused by, read from the source: a call in a controller action, a job or a listener names its class and member, any other call its file.',
    '',
  )
  if (targets.length === 0 && flow.unread.length === 0) {
    lines.push('No events, listeners, jobs, mail or notifications found.', '')
    return { fileName: FILE_NAME, content: lines.join('\n') }
  }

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
    const listeners = inModule.filter((target) => target.kind === 'listener')
    const unpaired = listeners.filter((listener) => !paired.has(targetKey(listener))).map((listener) => listener.className)
    if (unpaired.length > 0) lines.push(`Listeners paired with no event: ${cell(unpaired)}.`, '')
  }

  lines.push('## Flow', '', ...flowchart(flow), '')

  const unread = sortedUnique(flow.unread.map((entry) => `${entry.form} in ${ownerLabel(entry.owner)}`))
  const unparsed = sortedUnique(flow.unparsed)
  if (unread.length > 0 || unparsed.length > 0) {
    lines.push('## Not read', '', 'A call the reader could not follow to a class, and files it could not parse. What they cause is missing above.', '')
    for (const entry of unread) lines.push(`- ${entry}`)
    for (const file of unparsed) lines.push(`- \`${file}\` did not parse`)
    lines.push('')
  }

  return { fileName: FILE_NAME, content: lines.join('\n') }
}

/** Sources, events, listeners and what they send, one node per name; a broadcast is dotted. */
function flowchart(flow: EventFlow): string[] {
  const nodes = new Map<string, string>()
  const node = (label: string): string => {
    const id = mermaidToken(label)
    nodes.set(id, label)
    return id
  }
  const edges = new Set<string>()
  for (const site of flow.sites) {
    if (site.form === 'listen') continue
    const arrow = site.form === 'broadcast' ? '-.->|broadcast|' : '-->'
    edges.add(`  ${node(ownerLabel(site.owner))} ${arrow} ${node(site.target.className)}`)
  }
  for (const listen of flow.listens) edges.add(`  ${node(listen.event.className)} --> ${node(listen.listener.className)}`)
  const lines = ['```mermaid', 'flowchart LR']
  for (const [id, label] of [...nodes].sort(([a], [b]) => compareStrings(a, b))) lines.push(`  ${id}["${label.replace(/"/g, '#quot;')}"]`)
  lines.push(...[...edges].sort(compareStrings), '```')
  return lines
}
