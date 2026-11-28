/**
 * The entries of `config/navigation.ts` RFC 0040 §5 reads as facts: an edit is entries added, changed and removed only
 * when the file differs from its base by those entries and the imports their `can` models need, the entries both
 * sides keep in the same order and written alike. Anything else in the file keeps it `source-edited`.
 */

import type { ArrayExpression, File, ImportDeclaration, Node, Program } from '@babel/types'

import { canonicalSyntax, memberKeyName, sameComments, unwrapTypeAssertion } from '../ast-walk'
import { navigationEntryList, readNavigationFile, type NavigationFileEntry } from '../navigation-file'
import { parseSourceFile } from '../parse-cache'

/** The app root a reading resolves `can` model imports against: a change is read from git, never from a directory. */
const ROOT = '/__guren_app__'

/** An entry as both sides compare it: its `can` model as the module its import names, relative to the app root. */
export interface NavigationEntryReading {
  route: string
  label: string
  auth?: NavigationFileEntry['auth']
  where?: NavigationFileEntry['where']
  can?: { ability: string; className: string; module?: string }
}

export interface NavigationEntryChanges {
  added: NavigationEntryReading[]
  changed: Array<{ base: NavigationEntryReading; head: NavigationEntryReading }>
  removed: NavigationEntryReading[]
}

const ENTRY_KEYS: ReadonlySet<string> = new Set(['label', 'route', 'show'])

function reading(entry: NavigationFileEntry): NavigationEntryReading {
  const module = entry.can?.model.module
  return {
    route: entry.route,
    label: entry.label,
    ...(entry.auth !== undefined ? { auth: entry.auth } : {}),
    ...(entry.where !== undefined ? { where: entry.where } : {}),
    ...(entry.can ? { can: { ability: entry.can.ability, className: entry.can.model.className, ...(module?.startsWith(`${ROOT}/`) ? { module: module.slice(ROOT.length + 1) } : {}) } } : {}),
  }
}

/** A value with every object's keys in order, so two readings compare by what they hold. */
export const orderedJson = (value: unknown): string =>
  JSON.stringify(value, (_key, inner: unknown) => (inner && typeof inner === 'object' && !Array.isArray(inner) ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : inner))

const sameReading = (a: NavigationEntryReading, b: NavigationEntryReading): boolean => orderedJson(a) === orderedJson(b)

interface Side {
  ast: File
  list: ArrayExpression
  entries: Map<string, { entry: NavigationFileEntry; element: Node }>
}

function readSide(source: string, path: string): Side | undefined {
  const ast = parseSourceFile(source, path)
  if (!ast) return undefined
  const read = readNavigationFile(ast, { cwd: ROOT, file: `${ROOT}/${path}` })
  const list = navigationEntryList(ast)
  if (read.status !== 'read' || !list || list.elements.length !== read.entries.length) return undefined
  const entries = new Map<string, { entry: NavigationFileEntry; element: Node }>()
  read.entries.forEach((entry, index) => entries.set(entry.route, { entry, element: list.elements[index]! }))
  return { ast, list, entries }
}

/** An entry whose keys are all ones `defineNavigation()` reads: an added or changed one carries nothing the reading passes over. */
function onlyEntryKeys(element: Node): boolean {
  const node = unwrapTypeAssertion(element)
  return node.type === 'ObjectExpression' && node.properties.every((property) => property.type === 'ObjectProperty' && ENTRY_KEYS.has(memberKeyName(property) ?? ''))
}

/** Takes out the import specifiers that bind a `can` model of the side's entries, and a declaration they leave empty. */
function dropModelImports(program: Program, entries: Iterable<{ entry: NavigationFileEntry }>): void {
  const locals = new Set<string>()
  for (const { entry } of entries) if (entry.can) locals.add(entry.can.model.expression.split('.')[0]!)
  const emptied = new Set<ImportDeclaration>()
  for (const node of program.body) {
    if (node.type !== 'ImportDeclaration') continue
    const before = node.specifiers.length
    node.specifiers = node.specifiers.filter((specifier) => !locals.has(specifier.local.name))
    if (before > 0 && node.specifiers.length === 0) emptied.add(node)
  }
  program.body = program.body.filter((node) => node.type !== 'ImportDeclaration' || !emptied.has(node))
}

/**
 * The entries `head` adds, changes and removes against `base`, by route; `undefined` when the files differ by anything
 * else (a kept entry moved or written otherwise, an added or changed entry with a key the reading passes over, another
 * statement, a comment), or either side does not read as a `defineNavigation()` definition.
 */
export function navigationEntryChanges(base: string, head: string, path: string): NavigationEntryChanges | undefined {
  const [before, after] = [readSide(base, path), readSide(head, path)]
  if (!before || !after || !sameComments(before.ast, base, after.ast, head)) return undefined
  const kept = [...before.entries.keys()].filter((route) => after.entries.has(route))
  if (kept.join('\u0000') !== [...after.entries.keys()].filter((route) => before.entries.has(route)).join('\u0000')) return undefined

  const changes: NavigationEntryChanges = { added: [], changed: [], removed: [] }
  for (const [route, { entry, element }] of after.entries) {
    const was = before.entries.get(route)
    if (was === undefined) {
      if (!onlyEntryKeys(element)) return undefined
      changes.added.push(reading(entry))
      continue
    }
    const [from, to] = [reading(was.entry), reading(entry)]
    if (sameReading(from, to)) {
      // The same entry written otherwise is an edit the entries do not say.
      if (canonicalSyntax(was.element) !== canonicalSyntax(element)) return undefined
      continue
    }
    if (!onlyEntryKeys(element)) return undefined
    changes.changed.push({ base: from, head: to })
  }
  for (const [route, { entry }] of before.entries) if (!after.entries.has(route)) changes.removed.push(reading(entry))

  before.list.elements = []
  after.list.elements = []
  dropModelImports(before.ast.program, before.entries.values())
  dropModelImports(after.ast.program, after.entries.values())
  return canonicalSyntax(after.ast.program) === canonicalSyntax(before.ast.program) ? changes : undefined
}

