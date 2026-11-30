/**
 * The reading list of a change (RFC 0040 §12): for each fact above low, what it points at and the question it leaves,
 * nothing more of the file. A person who read it has read what the line could not judge; the full diff stays one link
 * away. Read from git objects at the merge base and the head, as `change:lane` reads the change. It holds locations,
 * never the changed text, so no line a change adds or removes (a token among them) reaches the evidence files.
 */
import { posix } from 'node:path'

import type { File, Node, ObjectExpression } from '@babel/types'

import { memberKeyName } from '../ast-walk'
import { runGitRaw } from '../changed-files'
import { classActionMembers } from '../controller-methods'
import { parseSourceFile } from '../parse-cache'
import { bracketedTokens, isAcceptanceId } from '../plan/acceptance-status'
import { readPolicyAbilities } from '../plan/policy-abilities'
import { FACT_CLASSES } from './fact-classes'
import type { Lane } from './fact-classes'
import { DEPENDENCY_FIELDS, type ChangeFact, type ChangeLaneReport } from './lane'
import { openChange, resolveChange, type ChangedPath, type ChangeReader, type ResolvedChange } from './resolve'

export type ReadingCategory = 'source' | 'schema' | 'added' | 'removed' | 'policy' | 'dependency' | 'high' | 'other'

export interface ReadingHunk {
  /** Lines on the item's `side`, 1-based and inclusive; 0 and 0 for lines removed before the first line. */
  start: number
  end: number
  /** The declaration the hunk falls in on that side (`DashboardController.index`), when one holds it. */
  span?: string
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
  /** The side the hunks' lines are on: the merge base for a file the change deletes, else the head. */
  side: 'base' | 'head'
  hunks?: ReadingHunk[]
  /** Hunks past `HUNKS_PER_FILE`, counted and not shown. */
  omittedHunks?: number
  /** Why no hunk is shown for a file that has some: a binary file, or a diff git could not give. */
  hunksUnavailable?: string
  /** An added file: its size in bytes, its exports, and the head files importing it. */
  size?: number
  exports?: string[]
  importers?: string[]
  /** A policy: its abilities added, removed, and rewritten (a body that differs). */
  abilities?: { added: string[]; removed: string[]; rewritten: string[] }
  /** A dependency file: each package whose range or locked version moved, with both sides. */
  packages?: Array<{ name: string; base?: string; head?: string }>
  /** Acceptance ids the file carries. */
  ids?: string[]
  /** What each fact says, with what it is about, on the first item it names. */
  notes: string[]
  /** `file` is named from the repository root: the path is outside the application. */
  outsideApp?: true
}

export interface ReadingList {
  schemaVersion: 1
  head: string
  mergeBase: string
  /** The application root below the repository root, with its trailing slash; empty at the root. */
  appPrefix: string
  items: ReadingItem[]
  /** Items past `ITEMS_LIMIT`, counted and not listed. */
  omittedItems: number
  /** What the list left out: the facts at low and the files only they name. */
  leftOut: { facts: number; files: number }
}

export const HUNKS_PER_FILE = 8
export const ITEMS_LIMIT = 200
/** Importers are searched for this many added or deleted files; past it the search is skipped and said so. */
export const IMPORTER_SEARCHES = 50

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

interface HunkRange {
  start: number
  end: number
  /** No line on this side: the lines were removed after `start` (0 is before the first line). */
  point: boolean
}

interface Hunks {
  head: HunkRange[]
  base: HunkRange[]
  binary: boolean
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u

/**
 * The hunk ranges between the merge base and the head, from `git diff -U0` with no context between hunks; `null` when
 * git gave no diff, which is not the same as an empty one. Only `@@` headers are read, never a changed line.
 */
async function hunksOf(cwd: string, change: Pick<ResolvedChange, 'mergeBase' | 'head'>, paths: readonly string[]): Promise<Hunks | null> {
  // `:(top,literal)`: git reads a pathspec from the directory it runs in, which is the application's, not the root.
  const diff = await runGitRaw(cwd, ['-c', 'core.quotepath=off', '-c', 'diff.interHunkContext=0', 'diff', '-U0', '--inter-hunk-context=0', '--no-color', '--no-ext-diff', '--no-relative', '-M', change.mergeBase, change.head, '--', ...paths.map((path) => `:(top,literal)${path}`)])
  if (diff === null) return null
  const result: Hunks = { head: [], base: [], binary: false }
  let inHunk = false
  const range = (startText: string, countText: string | undefined): HunkRange => {
    const start = Number(startText)
    const count = countText === undefined ? 1 : Number(countText)
    return { start, end: count === 0 ? start : start + count - 1, point: count === 0 }
  }
  for (const line of diff.split('\n')) {
    // A changed line starts with `+`, `-` or a space, so a line opening with `@@` or `Binary files` is git's own.
    if (line.startsWith('diff --git ')) { inHunk = false; continue }
    if (!inHunk && line.startsWith('Binary files ')) { result.binary = true; continue }
    const header = HUNK_HEADER.exec(line)
    if (!header) continue
    inHunk = true
    result.base.push(range(header[1]!, header[2]))
    result.head.push(range(header[3]!, header[4]))
  }
  return result
}

interface Declaration {
  name: string
  start: number
  end: number
}

/** The named top-level declarations of a file and the members `Router` dispatches to, by line. */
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

/** Every name a module exports: declarations, specifiers, `default`, and `* from '…'` for a whole module re-exported. */
export function moduleExports(ast: File): string[] {
  const names: string[] = []
  for (const node of ast.program.body) {
    if (node.type === 'ExportDefaultDeclaration') names.push('default')
    else if (node.type === 'ExportAllDeclaration') names.push(`* from '${node.source.value}'`)
    else if (node.type === 'ExportNamedDeclaration') {
      const declaration = node.declaration
      if (declaration?.type === 'VariableDeclaration') {
        for (const declarator of declaration.declarations) if (declarator.id.type === 'Identifier') names.push(declarator.id.name)
      } else if (declaration && 'id' in declaration && declaration.id?.type === 'Identifier') names.push(declaration.id.name)
      for (const specifier of node.specifiers) names.push(specifier.exported.type === 'Identifier' ? specifier.exported.name : specifier.exported.value)
    }
  }
  return names
}

/** The app-relative path an import specifier names, without extension, or `undefined` for a package. */
function specifierTarget(importer: string, specifier: string): string | undefined {
  const bare = specifier.replace(/\.[cm]?[jt]sx?$/u, '')
  if (bare.startsWith('@/')) return posix.normalize(bare.slice(2))
  if (bare.startsWith('./') || bare.startsWith('../')) return posix.normalize(posix.join(posix.dirname(importer), bare))
  return undefined
}

/** Every module specifier a file names: imports, re-exports and `import('…')`, comments never among them. */
function sourcesOf(ast: File): string[] {
  const sources: string[] = []
  const visit = (node: unknown): void => {
    if (!node || typeof node !== 'object') return
    const value = node as { type?: string; source?: { value?: unknown }; callee?: { type?: string }; arguments?: Array<{ type?: string; value?: unknown }> }
    if ((value.type === 'ImportDeclaration' || value.type === 'ExportNamedDeclaration' || value.type === 'ExportAllDeclaration') && typeof value.source?.value === 'string') sources.push(value.source.value)
    if (value.type === 'CallExpression' && value.callee?.type === 'Import' && value.arguments?.[0]?.type === 'StringLiteral' && typeof value.arguments[0].value === 'string') sources.push(value.arguments[0].value)
    for (const [key, child] of Object.entries(node)) {
      if (key === 'loc' || key === 'leadingComments' || key === 'trailingComments' || key === 'innerComments') continue
      if (Array.isArray(child)) child.forEach(visit)
      else if (child && typeof child === 'object' && 'type' in child) visit(child)
    }
  }
  visit(ast.program)
  return sources
}

/** The files of a side that import `file`, by a relative or `@/` specifier resolving to it (an index file by its directory). */
async function importersOf(reader: ChangeReader, side: 'base' | 'head', file: string): Promise<string[]> {
  const stem = file.replace(/\.[^./]+$/u, '')
  const index = posix.basename(stem) === 'index'
  const targets = new Set([stem, ...(index ? [posix.dirname(stem)] : [])])
  const needle = index ? posix.basename(posix.dirname(stem)) : posix.basename(stem)
  const importers: string[] = []
  for (const candidate of await reader.containing(side, needle)) {
    if (candidate === file || !SOURCE.test(candidate)) continue
    const ast = parseSourceFile((await reader.read(side, candidate)) ?? '', candidate)
    if (ast && sourcesOf(ast).some((specifier) => {
      const target = specifierTarget(candidate, specifier)
      return target !== undefined && targets.has(target)
    })) importers.push(candidate)
  }
  return importers.sort()
}

/** A manifest's dependency entries over the fields `change:lane` reads, each by name and the value it holds. */
function manifestRanges(text: string | null): Map<string, string> {
  const map = new Map<string, string>()
  try {
    const manifest = text ? (JSON.parse(text) as Record<string, unknown>) : {}
    for (const field of DEPENDENCY_FIELDS) {
      const entries = manifest[field]
      if (Array.isArray(entries)) {
        for (const name of entries) map.set(`${String(name)} (${field})`, 'listed')
      } else if (entries && typeof entries === 'object') {
        for (const [name, range] of Object.entries(entries)) map.set(field === 'dependencies' ? name : `${name} (${field})`, typeof range === 'string' ? range : JSON.stringify(range))
      }
    }
  } catch {
    // A manifest that does not parse lists nothing; its location still shows.
  }
  return map
}

/** `bun.lock` packages and their locked versions: each `"name": ["name@version", …` entry. */
function lockedVersions(text: string | null): Map<string, string> {
  const map = new Map<string, string>()
  for (const match of (text ?? '').matchAll(/^\s*"([^"]+)": \["((?:@[^"@/]+\/)?[^"@]+)@([^"]+)"/gmu)) map.set(match[1]!, match[3]!)
  return map
}

function moved(before: Map<string, string>, after: Map<string, string>): Array<{ name: string; base?: string; head?: string }> {
  return [...new Set([...before.keys(), ...after.keys()])].sort().filter((name) => before.get(name) !== after.get(name))
    .map((name) => ({ name, ...(before.has(name) ? { base: before.get(name) } : {}), ...(after.has(name) ? { head: after.get(name) } : {}) }))
}

/** A policy's abilities, as the lane's reader names them, each with its source: class members or a `definePolicy()` object's. */
function abilityBodies(text: string | null, file: string): Map<string, string> {
  const bodies = new Map<string, string>()
  const ast = text === null ? null : parseSourceFile(text, file)
  if (!ast || text === null) return bodies
  const className = posix.basename(file).replace(/\.[^.]+$/u, '')
  const read = readPolicyAbilities(ast, className)
  const names = new Set('declared' in read ? read.declared : [])
  const slice = (node: Node) => (typeof node.start === 'number' && typeof node.end === 'number' ? text.slice(node.start, node.end) : '')
  const visit = (node: unknown): void => {
    if (!node || typeof node !== 'object') return
    const value = node as Node
    if (value.type === 'ClassDeclaration' && value.id?.name === className) {
      for (const { member, name } of classActionMembers(value)) if (names.has(name) && !member.static) bodies.set(name, slice(member))
    }
    if (value.type === 'ObjectExpression') {
      for (const property of (value as ObjectExpression).properties) {
        if (property.type === 'SpreadElement') continue
        const name = memberKeyName(property)
        if (name !== undefined && names.has(name) && !bodies.has(name)) bodies.set(name, slice(property))
      }
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === 'loc') continue
      if (Array.isArray(child)) child.forEach(visit)
      else if (child && typeof child === 'object' && 'type' in child) visit(child)
    }
  }
  visit(ast.program)
  return bodies
}

/** Text for one line of markdown: no line break, and nothing that opens markup, a link, a heading or a table cell. */
export function markdownText(text: string): string {
  return text.replace(/\s+/gu, ' ').replace(/[\\`*_[\]()<>#|!~{}]/gu, (character) => `\\${character}`)
}

/** An inline code span that cannot be closed early: a backtick in the text is replaced. */
function codeText(text: string): string {
  return `\`${text.replace(/\s+/gu, ' ').replaceAll('`', 'ʼ')}\``
}

export interface ReadingListInput {
  cwd: string
  lane: ChangeLaneReport
}

interface ItemKey {
  file: string
  outside: boolean
  category: ReadingCategory
}

function noteOf(fact: ChangeFact): string {
  return fact.target && !fact.message.includes(fact.target) ? `${fact.message} (${fact.target})` : fact.message
}

/** The list for a judged change; the change is resolved again from the lane's commits, as `change:evidence` reads it. */
export async function buildReadingList({ cwd, lane }: ReadingListInput): Promise<ReadingList> {
  const change = await resolveChange(cwd, lane.base, lane.head)
  const { reader, dispose } = openChange(cwd, change)
  try {
    const appPaths = new Map(change.paths.filter((entry) => !entry.outsideApp).map((entry) => [entry.path, entry]))
    const outsidePaths = new Map(change.paths.filter((entry) => entry.outsideApp).map((entry) => [entry.path, entry]))
    const above = lane.facts.filter((fact) => fact.lane !== 'low')
    const low = lane.facts.filter((fact) => fact.lane === 'low')
    // One item per file and category, so a schema fact keeps its own question beside an edit to the same file.
    const groups = new Map<string, { key: ItemKey; facts: ChangeFact[] }>()
    const fileless: ChangeFact[] = []
    for (const fact of above) {
      const files = fact.files.filter((file) => !SNAPSHOT.test(file))
      // A fact naming only snapshots or nothing is still read, by what it says; a snapshot's body never is.
      if (files.length === 0) { fileless.push(fact); continue }
      for (const file of files) {
        // A path may be both the application's and the repository root's; `outside-app` names the root's.
        const outside = fact.code === 'outside-app' ? outsidePaths.has(file) : !appPaths.has(file) && outsidePaths.has(file)
        const key: ItemKey = { file, outside, category: categoryOf(fact) }
        const id = `${outside ? 'root' : 'app'}:${key.category}:${file}`
        groups.set(id, { key, facts: [...(groups.get(id)?.facts ?? []), fact] })
      }
    }
    const shown = new Set(above.flatMap((fact) => fact.files))
    const items: ReadingItem[] = []
    const noted = new Set<string>()
    let searches = 0
    for (const { key, facts } of groups.values()) {
      const entry = (key.outside ? outsidePaths : appPaths).get(key.file)
      const item = await readingItem(cwd, change, reader, key, facts, entry, () => searches++ < IMPORTER_SEARCHES)
      item.notes = item.notes.filter((note) => !noted.has(note))
      for (const note of item.notes) noted.add(note)
      items.push(item)
    }
    for (const fact of fileless) {
      const category = categoryOf(fact)
      items.push({ lane: fact.lane, category, codes: [fact.code], file: '', side: 'head', question: QUESTIONS[category], notes: [noteOf(fact)], ...(fact.declaredBy ? { declaredBy: fact.declaredBy } : {}) })
    }
    items.sort((a, b) => LANE_ORDER[a.lane] - LANE_ORDER[b.lane]
      || Number(a.declaredBy !== undefined) - Number(b.declaredBy !== undefined)
      || CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category)
      || a.file.localeCompare(b.file))
    return {
      schemaVersion: 1,
      head: change.head,
      mergeBase: change.mergeBase,
      appPrefix: change.appPrefix,
      items: items.slice(0, ITEMS_LIMIT),
      omittedItems: Math.max(items.length - ITEMS_LIMIT, 0),
      leftOut: { facts: low.length, files: new Set(low.flatMap((fact) => fact.files).filter((file) => !shown.has(file))).size },
    }
  } finally {
    await dispose()
  }
}

async function readingItem(cwd: string, change: ResolvedChange, reader: ChangeReader, key: ItemKey, facts: ChangeFact[], entry: ChangedPath | undefined, mayLook: () => boolean): Promise<ReadingItem> {
  const { file, outside, category } = key
  const lane: Lane = facts.some((fact) => fact.lane === 'high') ? 'high' : 'medium'
  const declared = facts.find((fact) => fact.declaredBy)?.declaredBy
  const read = (side: 'base' | 'head', path: string) => (outside ? reader.readOutside(side, path) : reader.read(side, path))
  const basePath = entry?.oldPath ?? file
  const [before, after] = await Promise.all([read('base', basePath), read('head', file)])
  const deleted = after === null
  const item: ReadingItem = {
    lane, category, file, question: QUESTIONS[category], side: deleted ? 'base' : 'head',
    codes: [...new Set(facts.map((fact) => fact.code))],
    notes: [...new Set(facts.map(noteOf))],
    ...(declared ? { declaredBy: declared } : {}),
    ...(outside ? { outsideApp: true as const } : {}),
  }
  // The importer search reads the application's files, so a path outside it names none.
  const importers = async (side: 'base' | 'head', path: string) => {
    if (outside) return
    if (mayLook()) item.importers = await importersOf(reader, side, path)
    else item.notes.push(`Importers not searched: past the first ${IMPORTER_SEARCHES} added or deleted files.`)
  }
  if (category === 'removed' && deleted) {
    await importers('base', basePath)
    return item
  }
  if (category === 'added' && before === null && after !== null) {
    const ast = SOURCE.test(file) ? parseSourceFile(after, file) : null
    const size = Number((await runGitRaw(cwd, ['cat-file', '-s', `${change.head}:${outside ? '' : change.appPrefix}${file}`]))?.trim())
    item.size = Number.isFinite(size) && size >= 0 ? size : Buffer.byteLength(after)
    item.exports = ast ? moduleExports(ast) : []
    await importers('head', file)
    return item
  }

  // Every other item (a high or schema file added or deleted among them) is read by its hunks.
  const repoPath = (path: string) => (outside ? path : change.appPrefix + path)
  const diff = await hunksOf(cwd, change, [repoPath(file), ...(entry?.oldPath ? [repoPath(entry.oldPath)] : [])])
  if (diff === null) item.hunksUnavailable = 'git could not give the diff'
  else if (diff.binary) item.hunksUnavailable = 'a binary file'
  else {
    const text = deleted ? before : after
    const ast = text !== null && SOURCE.test(file) ? parseSourceFile(text, file) : null
    const found = ast ? declarations(ast) : []
    const hunks = (deleted ? diff.base : diff.head).map((range) => {
      // A point (lines removed) falls in no declaration: the one starting there is not the one they were in.
      const span = range.point ? undefined : spanFor(found, range.start, range.end)
      return { start: range.start, end: range.end, ...(span ? { span } : {}) }
    })
    item.hunks = hunks.slice(0, HUNKS_PER_FILE)
    if (hunks.length > HUNKS_PER_FILE) item.omittedHunks = hunks.length - HUNKS_PER_FILE
  }

  if (facts.some((fact) => fact.code.startsWith('policy-'))) {
    const was = abilityBodies(before, basePath)
    const now = abilityBodies(after, file)
    item.abilities = {
      added: [...now.keys()].filter((name) => !was.has(name)).sort(),
      removed: [...was.keys()].filter((name) => !now.has(name)).sort(),
      rewritten: [...now.keys()].filter((name) => was.has(name) && was.get(name) !== now.get(name)).sort(),
    }
  }
  if (facts.some((fact) => fact.code === 'dependencies-changed')) {
    if (posix.basename(file) === 'package.json') item.packages = moved(manifestRanges(before), manifestRanges(after))
    else if (posix.basename(file) === 'bun.lock') item.packages = moved(lockedVersions(before), lockedVersions(after))
  }
  // A test's id sits in its title, which an edit to its body leaves out of the hunk: a high file is read whole for them.
  const ids = category === 'high' ? [...new Set(bracketedTokens((deleted ? before : after) ?? '').filter(isAcceptanceId))] : []
  if (ids.length) item.ids = ids
  return item
}

/** A location's link where the run knows its repository (GitHub Actions sets both), else the path and lines. */
export function readingLocation(list: Pick<ReadingList, 'head' | 'mergeBase' | 'appPrefix'>, item: Pick<ReadingItem, 'file' | 'outsideApp' | 'side'>, hunk?: Pick<ReadingHunk, 'start' | 'end'>, env: NodeJS.ProcessEnv = process.env): string {
  const lines = hunk && hunk.start > 0 ? (hunk.start === hunk.end ? `#L${hunk.start}` : `#L${hunk.start}-L${hunk.end}`) : ''
  const label = `${item.file}${hunk ? `:${hunk.start}${hunk.end === hunk.start ? '' : `-${hunk.end}`}` : ''}${item.side === 'base' ? ' (base)' : ''}`
  const server = env.GITHUB_SERVER_URL
  const repository = env.GITHUB_REPOSITORY
  if (!server || !repository || !server.startsWith('https://') || !/^[\w.-]+\/[\w.-]+$/u.test(repository)) return codeText(label)
  const path = ((item.outsideApp ? '' : list.appPrefix) + item.file).split('/').map(encodeURIComponent).join('/')
  return `[${markdownText(label)}](${server}/${repository}/blob/${item.side === 'base' ? list.mergeBase : list.head}/${path}${lines})`
}

/** The list as the section `evidence.md` carries, each item a link to its lines; every text from the change is escaped. */
export function renderReadingList(list: ReadingList, env: NodeJS.ProcessEnv = process.env): string[] {
  const lines = ['### Reading list', '']
  if (!list.items.length) lines.push('Nothing above low: no file needs reading here.')
  for (const item of list.items) {
    const where = !item.file ? '' : item.hunks?.length ? item.hunks.map((hunk) => `${readingLocation(list, item, hunk, env)}${hunk.span ? ` (${markdownText(hunk.span)})` : ''}`).join(', ') : readingLocation(list, item, undefined, env)
    const extra = [
      item.declaredBy ? `declared by ${codeText(item.declaredBy)}` : 'outside the plan',
      item.omittedHunks ? `${item.omittedHunks} more hunk${item.omittedHunks === 1 ? '' : 's'}` : '',
      item.hunksUnavailable ? `no hunks: ${markdownText(item.hunksUnavailable)}` : '',
      item.size !== undefined ? `${item.size} bytes` : '',
      item.exports ? (item.exports.length ? `exports ${item.exports.map(codeText).join(', ')}` : 'exports nothing') : '',
      item.importers ? (item.importers.length ? `imported by ${item.importers.map(codeText).join(', ')}` : 'imported by nothing') : '',
      item.abilities ? `abilities added: ${item.abilities.added.map(codeText).join(', ') || 'none'}; removed: ${item.abilities.removed.map(codeText).join(', ') || 'none'}; rewritten: ${item.abilities.rewritten.map(codeText).join(', ') || 'none'}` : '',
      item.packages?.length ? item.packages.map((entry) => `${codeText(entry.name)} ${codeText(entry.base ?? 'absent')} → ${codeText(entry.head ?? 'absent')}`).join(', ') : '',
      item.ids?.length ? `ids ${item.ids.map(codeText).join(', ')}` : '',
    ].filter((part) => part.length > 0)
    lines.push(`- **${item.lane}** ${item.question}${where ? ` ${where}` : ''} (${item.codes.map(codeText).join(', ')}; ${extra.join('; ')})`)
    for (const note of item.notes) lines.push(`  - ${markdownText(note)}`)
  }
  if (list.omittedItems) lines.push('', `${list.omittedItems} more item${list.omittedItems === 1 ? '' : 's'} past the first ${ITEMS_LIMIT}, not listed.`)
  lines.push('', `Left out: ${list.leftOut.facts} fact${list.leftOut.facts === 1 ? '' : 's'} at low, naming ${list.leftOut.files} file${list.leftOut.files === 1 ? '' : 's'} not listed above.`)
  return lines
}
