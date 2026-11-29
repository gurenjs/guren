/**
 * The reading list of a change (RFC 0040 §12): for each fact above low, what it points at and the question it leaves,
 * nothing more of the file. A person who read it has read what the line could not judge; the full diff stays one link
 * away. Read from git objects at the merge base and the head, as `change:lane` reads the change.
 */
import type { File, Node } from '@babel/types'

import { runGitRaw } from '../changed-files'
import { classActionMembers } from '../controller-methods'
import { parseSourceFile } from '../parse-cache'
import { bracketedTokens, isAcceptanceId } from '../plan/acceptance-status'
import { exportedNames } from '../plan/app-detail'
import { FACT_CLASSES } from './fact-classes'
import type { Lane } from './fact-classes'
import type { ChangeFact, ChangeLaneReport } from './lane'
import { openChange, resolveChange, type ChangeReader, type ResolvedChange } from './resolve'

export type ReadingCategory = 'source' | 'schema' | 'added' | 'removed' | 'policy' | 'dependency' | 'high' | 'other'

export interface ReadingHunk {
  /** Head lines, 1-based and inclusive; a hunk that only removes lines names the line after which they were. */
  start: number
  end: number
  /** The declaration the hunk falls in at the head (`DashboardController.index`), when one holds it. */
  span?: string
  /** The hunk as `git diff` prints it, cut to `HUNK_LINES`. */
  text: string
}

export interface ReadingItem {
  lane: Lane
  category: ReadingCategory
  /** The fact codes that put the file here. */
  codes: string[]
  file: string
  question: string
  /** The plan element whose declaration a fact rests on; absent is outside the plan, which is read first. */
  declaredBy?: string
  hunks?: ReadingHunk[]
  /** An added file: its size, its exports, and the head files naming it in an import. */
  size?: number
  exports?: string[]
  importers?: string[]
  /** A policy: its abilities added, removed, and rewritten (a hunk inside the method). */
  abilities?: { added: string[]; removed: string[]; rewritten: string[] }
  /** A dependency file: each package whose range moved, with both sides. */
  packages?: Array<{ name: string; base?: string; head?: string }>
  /** Acceptance ids the hunks carry. */
  ids?: string[]
  /** What each fact says, as `change:lane` prints it, on the first item it names. */
  notes: string[]
  /** `file` is named from the repository root: the path is outside the application. */
  outsideApp?: true
}

export interface ReadingList {
  schemaVersion: 1
  head: string
  /** The application root below the repository root, with its trailing slash; empty at the root. */
  appPrefix: string
  items: ReadingItem[]
  /** What the list left out: the facts at low and the files only they name. */
  leftOut: { facts: number; files: number }
}

export const HUNK_LINES = 40
export const HUNKS_PER_FILE = 8

const QUESTIONS: Record<ReadingCategory, string> = {
  source: 'Is this edit part of the work?',
  schema: 'Did the plan leave this out, or did the change add it?',
  added: 'Is this a helper of declared work?',
  removed: 'Is anything left that needed it?',
  policy: 'Who can do what now?',
  dependency: 'Is this one meant?',
  high: 'These are high: two people read them.',
  other: 'Is this part of the work?',
}

const CATEGORY_ORDER: ReadingCategory[] = ['high', 'source', 'schema', 'added', 'removed', 'policy', 'dependency', 'other']
const LANE_ORDER: Record<Lane, number> = { high: 0, medium: 1, low: 2 }

const CATEGORY_BY_CODE: Partial<Record<string, ReadingCategory>> = {
  'source-edited': 'source',
  'source-renamed': 'source',
  'outside-app': 'source',
  'schema-changed': 'schema',
  migration: 'schema',
  'file-added': 'added',
  'non-source-added': 'added',
  'file-removed': 'removed',
  'source-removed': 'removed',
  'policy-changed': 'policy',
  'policy-added': 'policy',
  'dependencies-changed': 'dependency',
}

function categoryOf(fact: ChangeFact): ReadingCategory {
  if (FACT_CLASSES[fact.code].kind === 'always-high') return 'high'
  return CATEGORY_BY_CODE[fact.code] ?? 'other'
}

const SOURCE = /\.(?:[cm]?[jt]sx?)$/u
const SNAPSHOT = /(?:^|\/)snapshot\.json$/u

/** The hunks of one file between the merge base and the head, from `git diff -U0`. */
async function hunksOf(cwd: string, change: Pick<ResolvedChange, 'mergeBase' | 'head'>, paths: readonly string[]): Promise<ReadingHunk[]> {
  // `:(top,literal)`: git reads a pathspec from the directory it runs in, which is the application's, not the root.
  const diff = await runGitRaw(cwd, ['-c', 'core.quotepath=off', 'diff', '-U0', '--no-color', '--no-ext-diff', '--no-relative', '-M', change.mergeBase, change.head, '--', ...paths.map((path) => `:(top,literal)${path}`)])
  if (!diff) return []
  const hunks: ReadingHunk[] = []
  let current: { start: number; end: number; lines: string[] } | undefined
  for (const line of diff.split('\n')) {
    const header = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/u.exec(line)
    if (header) {
      if (current) hunks.push({ start: current.start, end: current.end, text: current.lines.join('\n') })
      const start = Number(header[1])
      const count = header[2] === undefined ? 1 : Number(header[2])
      current = { start: Math.max(start, 1), end: Math.max(start + count - 1, start, 1), lines: [line] }
    } else if (current && (line.startsWith('+') || line.startsWith('-') || line.startsWith('\\')) && !line.startsWith('+++') && !line.startsWith('---')) {
      if (current.lines.length <= HUNK_LINES) current.lines.push(current.lines.length === HUNK_LINES ? '…' : line)
    }
  }
  if (current) hunks.push({ start: current.start, end: current.end, text: current.lines.join('\n') })
  return hunks
}

interface Declaration {
  name: string
  start: number
  end: number
}

/** The named declarations of a file and their methods, by line, innermost last. */
function declarations(ast: File): Declaration[] {
  const found: Declaration[] = []
  const add = (name: string, node: Node) => { if (node.loc) found.push({ name, start: node.loc.start.line, end: node.loc.end.line }) }
  const visit = (node: Node): void => {
    if (node.type === 'ExportNamedDeclaration' || node.type === 'ExportDefaultDeclaration') {
      if (node.declaration) visit(node.declaration)
      return
    }
    if (node.type === 'ClassDeclaration' && node.id) {
      add(node.id.name, node)
      // The members `Router` dispatches to, a method or a function-valued field alike, which a policy's abilities are too.
      for (const { member, name } of classActionMembers(node)) add(`${node.id.name}.${name}`, member)
    } else if (node.type === 'FunctionDeclaration' && node.id) {
      add(node.id.name, node)
    } else if (node.type === 'VariableDeclaration') {
      for (const declarator of node.declarations) if (declarator.id.type === 'Identifier') add(declarator.id.name, declarator)
    }
  }
  for (const node of ast.program.body) visit(node)
  return found
}

function spanFor(found: readonly Declaration[], start: number, end: number): string | undefined {
  let best: Declaration | undefined
  for (const declaration of found) {
    if (declaration.start <= start && declaration.end >= end && (!best || declaration.end - declaration.start <= best.end - best.start)) best = declaration
  }
  return best?.name
}

/** The files of a side that import `file` by a relative or `@/` specifier ending in its path without the extension. */
async function importersOf(reader: ChangeReader, side: 'base' | 'head', file: string): Promise<string[]> {
  const stem = file.replace(/\.[^./]+$/u, '').split('/').at(-1)!
  const tail = file.replace(/\.[^./]+$/u, '').replace(/\/index$/u, '')
  const importers: string[] = []
  for (const candidate of await reader.containing(side, stem)) {
    if (candidate === file || !SOURCE.test(candidate)) continue
    const text = (await reader.read(side, candidate)) ?? ''
    const specifiers = [...text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/gu)].map((match) => match[1]!)
    if (specifiers.some((specifier) => specifier.replace(/\.[cm]?[jt]sx?$/u, '').endsWith(tail.split('/').slice(-2).join('/')) || specifier.replace(/\.[cm]?[jt]sx?$/u, '').endsWith(`/${stem}`))) importers.push(candidate)
  }
  return importers.sort()
}

const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'] as const

function packageChanges(base: string | null, head: string | null): Array<{ name: string; base?: string; head?: string }> {
  const ranges = (text: string | null): Map<string, string> => {
    const map = new Map<string, string>()
    try {
      const manifest = text ? (JSON.parse(text) as Record<string, Record<string, string> | undefined>) : {}
      for (const field of DEPENDENCY_FIELDS) for (const [name, range] of Object.entries(manifest[field] ?? {})) map.set(`${name}${field === 'dependencies' ? '' : ` (${field})`}`, String(range))
    } catch {
      // A manifest that does not parse lists nothing; its hunks still show.
    }
    return map
  }
  const before = ranges(base)
  const after = ranges(head)
  return [...new Set([...before.keys(), ...after.keys()])].sort().filter((name) => before.get(name) !== after.get(name))
    .map((name) => ({ name, ...(before.has(name) ? { base: before.get(name) } : {}), ...(after.has(name) ? { head: after.get(name) } : {}) }))
}

function abilityNames(ast: File | null): string[] {
  if (!ast) return []
  return declarations(ast).filter((declaration) => declaration.name.includes('.')).map((declaration) => declaration.name.split('.')[1]!)
}

export interface ReadingListInput {
  cwd: string
  lane: ChangeLaneReport
}

/** The list for a judged change; the change is resolved again from the lane's commits, as `change:evidence` reads it. */
export async function buildReadingList({ cwd, lane }: ReadingListInput): Promise<ReadingList> {
  const change = await resolveChange(cwd, lane.base, lane.head)
  const { reader, dispose } = openChange(cwd, change)
  try {
    const above = lane.facts.filter((fact) => fact.lane !== 'low')
    const low = lane.facts.filter((fact) => fact.lane === 'low')
    const shown = new Set(above.flatMap((fact) => fact.files))
    const byFile = new Map<string, ChangeFact[]>()
    for (const fact of above) for (const file of fact.files) byFile.set(file, [...(byFile.get(file) ?? []), fact])
    const items: ReadingItem[] = []
    const noted = new Set<string>()
    for (const [file, facts] of byFile) {
      if (SNAPSHOT.test(file)) continue
      const item = await readingItem(cwd, change, reader, file, facts)
      item.notes = item.notes.filter((note) => !noted.has(note))
      for (const note of item.notes) noted.add(note)
      items.push(item)
    }
    // A fact that names no file (an advisory, a reader that could not read) is still read: by what it says.
    for (const fact of above.filter((candidate) => candidate.files.length === 0)) {
      const category = categoryOf(fact)
      items.push({ lane: fact.lane, category, codes: [fact.code], file: fact.target ?? '', question: QUESTIONS[category], notes: [fact.message], ...(fact.declaredBy ? { declaredBy: fact.declaredBy } : {}) })
    }
    items.sort((a, b) => LANE_ORDER[a.lane] - LANE_ORDER[b.lane]
      || Number(a.declaredBy !== undefined) - Number(b.declaredBy !== undefined)
      || CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category)
      || a.file.localeCompare(b.file))
    return {
      schemaVersion: 1,
      head: change.head,
      appPrefix: change.appPrefix,
      items,
      leftOut: { facts: low.length, files: new Set(low.flatMap((fact) => fact.files).filter((file) => !shown.has(file))).size },
    }
  } finally {
    await dispose()
  }
}

async function readingItem(cwd: string, change: ResolvedChange, reader: ChangeReader, file: string, facts: ChangeFact[]): Promise<ReadingItem> {
  const lane: Lane = facts.some((fact) => fact.lane === 'high') ? 'high' : 'medium'
  const categories = facts.map(categoryOf)
  const category = CATEGORY_ORDER.find((candidate) => categories.includes(candidate)) ?? 'other'
  const declared = facts.find((fact) => fact.declaredBy)?.declaredBy
  const entry = change.paths.find((path) => path.path === file)
  const base: ReadingItem = { lane, category, codes: [...new Set(facts.map((fact) => fact.code))], file, question: QUESTIONS[category], notes: [...new Set(facts.map((fact) => fact.message))], ...(declared ? { declaredBy: declared } : {}) }
  // A path outside the application is named from the repository root; every other path from the application's.
  const outside = entry?.outsideApp === true
  if (outside) base.outsideApp = true
  const read = (side: 'base' | 'head', path: string) => (outside ? reader.readOutside(side, path) : reader.read(side, path))
  const [before, after] = await Promise.all([read('base', entry?.oldPath ?? file), read('head', file)])

  // The importer search reads the application's files, so a path outside it names none.
  if (category === 'removed' || after === null) {
    return { ...base, ...(category === 'removed' ? {} : { question: QUESTIONS.removed }), ...(outside ? {} : { importers: await importersOf(reader, 'base', entry?.oldPath ?? file) }) }
  }
  // An added migration is read by its statements, as the schema's hunks are, never as a helper file.
  if ((category === 'added' || before === null) && category !== 'schema') {
    const ast = SOURCE.test(file) ? parseSourceFile(after, file) : null
    return { ...base, ...(category === 'added' ? {} : { question: QUESTIONS.added }), size: Buffer.byteLength(after), exports: ast ? (exportedNames(ast, 'anywhere') ?? []) : [], ...(outside ? {} : { importers: await importersOf(reader, 'head', file) }) }
  }

  const repoPath = (path: string) => (outside ? path : change.appPrefix + path)
  const raw = (await hunksOf(cwd, change, [repoPath(file), ...(entry?.oldPath ? [repoPath(entry.oldPath)] : [])])).slice(0, HUNKS_PER_FILE)
  const ast = SOURCE.test(file) ? parseSourceFile(after, file) : null
  const found = ast ? declarations(ast) : []
  const hunks = raw.map((hunk) => {
    const span = spanFor(found, hunk.start, hunk.end)
    return span ? { ...hunk, span } : hunk
  })
  const item: ReadingItem = { ...base, hunks }
  if (category === 'policy') {
    const was = new Set(abilityNames(before === null ? null : parseSourceFile(before, file)))
    const now = new Set(abilityNames(ast))
    const rewritten = [...new Set(hunks.map((hunk) => hunk.span?.split('.')[1]).filter((name): name is string => name !== undefined && was.has(name) && now.has(name)))]
    item.abilities = { added: [...now].filter((name) => !was.has(name)), removed: [...was].filter((name) => !now.has(name)), rewritten }
  }
  if (category === 'dependency' && file.endsWith('package.json')) item.packages = packageChanges(before, after)
  // A test's id sits in its title, which an edit to its body leaves out of the hunk: a high file is read whole for them.
  const ids = [...new Set((category === 'high' ? bracketedTokens(after) : hunks.flatMap((hunk) => bracketedTokens(hunk.text))).filter(isAcceptanceId))]
  if (ids.length) item.ids = ids
  return item
}

/** A head line's link where the run knows its repository (GitHub Actions sets both), else the path and lines. */
export function readingLocation(list: Pick<ReadingList, 'head' | 'appPrefix'>, file: string, hunk?: Pick<ReadingHunk, 'start' | 'end'>, env: NodeJS.ProcessEnv = process.env, outsideApp = false): string {
  const lines = hunk ? (hunk.start === hunk.end ? `#L${hunk.start}` : `#L${hunk.start}-L${hunk.end}`) : ''
  const label = `${file}${hunk ? `:${hunk.start}${hunk.end === hunk.start ? '' : `-${hunk.end}`}` : ''}`
  const server = env.GITHUB_SERVER_URL
  const repository = env.GITHUB_REPOSITORY
  if (!server || !repository || !server.startsWith('https://') || !/^[\w.-]+\/[\w.-]+$/u.test(repository)) return `\`${label}\``
  const path = ((outsideApp ? '' : list.appPrefix) + file).split('/').map(encodeURIComponent).join('/')
  return `[${label}](${server}/${repository}/blob/${list.head}/${path}${lines})`
}

/** The list as the section `evidence.md` carries, each item a link to its lines at the head. */
export function renderReadingList(list: ReadingList, env: NodeJS.ProcessEnv = process.env): string[] {
  const lines = ['### Reading list', '']
  if (!list.items.length) lines.push('Nothing above low: no file needs reading here.')
  for (const item of list.items) {
    const where = !item.file ? '' : item.hunks?.length ? item.hunks.map((hunk) => `${readingLocation(list, item.file, hunk, env, item.outsideApp)}${hunk.span ? ` (${hunk.span})` : ''}`).join(', ') : readingLocation(list, item.file, undefined, env, item.outsideApp)
    const extra = [
      item.declaredBy ? `declared by \`${item.declaredBy}\`` : 'outside the plan',
      item.exports?.length ? `exports ${item.exports.map((name) => `\`${name}\``).join(', ')}` : '',
      item.importers ? (item.importers.length ? `imported by ${item.importers.map((path) => `\`${path}\``).join(', ')}` : 'imported by nothing') : '',
      item.abilities ? `abilities added: ${item.abilities.added.join(', ') || 'none'}; removed: ${item.abilities.removed.join(', ') || 'none'}; rewritten: ${item.abilities.rewritten.join(', ') || 'none'}` : '',
      item.packages?.length ? item.packages.map((entry) => `\`${entry.name}\` ${entry.base ?? 'absent'} → ${entry.head ?? 'absent'}`).join(', ') : '',
      item.ids?.length ? `ids ${item.ids.join(', ')}` : '',
    ].filter((part) => part.length > 0)
    lines.push(`- **${item.lane}** ${item.question}${where ? ` ${where}` : ''} (${item.codes.join(', ')}; ${extra.join('; ')})`)
    for (const note of item.notes) lines.push(`  - ${note}`)
  }
  lines.push('', `Left out: ${list.leftOut.facts} fact${list.leftOut.facts === 1 ? '' : 's'} at low, naming ${list.leftOut.files} file${list.leftOut.files === 1 ? '' : 's'} not listed above.`)
  return lines
}
