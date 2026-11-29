/**
 * The entries of `config/navigation.ts` RFC 0040 §5 reads as facts: an edit is entries added, changed and removed only
 * when the file differs from its base by those entries and the imports their `can` models need, the entries both
 * sides keep in the same order and meaning the same. Anything else in the file keeps it `source-edited`.
 */

import type { ArrayExpression, File, ImportDeclaration, Node, Program } from '@babel/types'

import { canonicalSyntax, memberKeyName, sameComments, unwrapTypeAssertion } from '../ast-walk'
import { navigationEntryList, readNavigationFile, type NavigationFileEntry } from '../navigation-file'
import { parseSourceFile } from '../parse-cache'
import { importsByLocal } from '../schema-binding'

/** The app root a reading resolves `can` model imports against: a change is read from git, never from a directory. */
const ROOT = '/__guren_app__'

/**
 * An entry as both sides compare it. A `can` model carries the module its import names relative to the app root, and
 * `binding`, how the file binds the name (the import's kind, specifier and imported name), so a kept entry whose
 * import changes is a change.
 */
export interface NavigationEntryReading {
  route: string
  label: string
  auth?: NavigationFileEntry['auth']
  where?: NavigationFileEntry['where']
  can?: { ability: string; className: string; module?: string; binding: string; typeOnly?: true }
}

export interface NavigationEntryChanges {
  added: NavigationEntryReading[]
  changed: Array<{ base: NavigationEntryReading; head: NavigationEntryReading }>
  removed: NavigationEntryReading[]
}

const ENTRY_KEYS: ReadonlySet<string> = new Set(['label', 'route', 'show'])

const localOf = (entry: NavigationFileEntry): string | undefined => entry.can?.model.expression.split('.')[0]

function reading(entry: NavigationFileEntry, imports: ReturnType<typeof importsByLocal>): NavigationEntryReading {
  const module = entry.can?.model.module
  const local = localOf(entry)
  const bound = local === undefined ? undefined : imports.get(local)
  return {
    route: entry.route,
    label: entry.label,
    ...(entry.auth !== undefined ? { auth: entry.auth } : {}),
    ...(entry.where !== undefined ? { where: entry.where } : {}),
    ...(entry.can ? {
      can: {
        ability: entry.can.ability,
        className: entry.can.model.className,
        ...(module?.startsWith(`${ROOT}/`) ? { module: module.slice(ROOT.length + 1) } : {}),
        binding: bound ? `${bound.kind}:${bound.source}:${bound.imported}` : 'file',
        ...(bound?.typeOnly ? { typeOnly: true as const } : {}),
      },
    } : {}),
  }
}

/**
 * A value with every object's keys in order, so two readings compare by what they hold. A number JSON cannot write
 * (`1e309`) keeps its own text rather than reading as `null`.
 */
export const orderedJson = (value: unknown): string =>
  JSON.stringify(value, (_key, inner: unknown) => {
    if (typeof inner === 'number' && !Number.isFinite(inner)) return { $number: String(inner) }
    return inner && typeof inner === 'object' && !Array.isArray(inner) ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : inner
  })

const sameReading = (a: NavigationEntryReading, b: NavigationEntryReading): boolean => orderedJson(a) === orderedJson(b)

interface Side {
  ast: File
  list: ArrayExpression
  entries: Map<string, { entry: NavigationFileEntry; element: Node; reading: NavigationEntryReading }>
}

function readSide(source: string, path: string): Side | undefined {
  const ast = parseSourceFile(source, path)
  if (!ast) return undefined
  const read = readNavigationFile(ast, { cwd: ROOT, file: `${ROOT}/${path}` })
  const list = navigationEntryList(ast)
  if (read.status !== 'read' || !list || list.elements.length !== read.entries.length) return undefined
  const imports = importsByLocal(ast.program.body)
  const entries: Side['entries'] = new Map()
  read.entries.forEach((entry, index) => entries.set(entry.route, { entry, element: list.elements[index]!, reading: reading(entry, imports) }))
  return { ast, list, entries }
}

/** Each key named once and `show` holding something: the reading keeps a repeated key's last value, which would hide the first. */
function uniqueKeys(node: Node, allowed?: ReadonlySet<string>): boolean {
  if (node.type !== 'ObjectExpression') return false
  const keys = node.properties.map((property) => (property.type === 'ObjectProperty' && !property.computed ? memberKeyName(property) : undefined))
  return keys.every((key) => key !== undefined && (!allowed || allowed.has(key))) && new Set(keys).size === keys.length
}

/** An entry `defineNavigation()` reads whole: nothing the reading passes over, and no `show: {}`, which still asks for the user. */
function plainEntry(element: Node): boolean {
  const node = unwrapTypeAssertion(element)
  if (!uniqueKeys(node, ENTRY_KEYS) || node.type !== 'ObjectExpression') return false
  const show = node.properties.find((property) => property.type === 'ObjectProperty' && memberKeyName(property) === 'show')
  if (show?.type !== 'ObjectProperty') return true
  const value = unwrapTypeAssertion(show.value as Node)
  return uniqueKeys(value) && value.type === 'ObjectExpression' && value.properties.length > 0
}

interface ImportSpecifierAt {
  declaration: ImportDeclaration
  specifier: ImportDeclaration['specifiers'][number]
  key: string
}

const specifiersOf = (program: Program): ImportSpecifierAt[] =>
  program.body.flatMap((node) => (node.type === 'ImportDeclaration' ? node.specifiers.map((specifier) => ({ declaration: node, specifier, key: canonicalSyntax({ ...node, specifiers: [specifier] }) })) : []))

/**
 * Takes out of both programs the import specifiers one side has and the other does not, when each binds a `can` model
 * of an entry that side adds, changes or removes and no kept entry's; `false` when another one differs.
 */
function dropEntryImports(before: Program, after: Program, gone: ReadonlySet<string>, added: ReadonlySet<string>, kept: ReadonlySet<string>): boolean {
  const [base, head] = [specifiersOf(before), specifiersOf(after)]
  const unmatched = [...base]
  const headOnly: ImportSpecifierAt[] = []
  for (const at of head) {
    const index = unmatched.findIndex((candidate) => candidate.key === at.key)
    if (index === -1) headOnly.push(at)
    else unmatched.splice(index, 1)
  }
  const allowed = (at: ImportSpecifierAt, locals: ReadonlySet<string>): boolean => locals.has(at.specifier.local.name) && !kept.has(at.specifier.local.name)
  if (!headOnly.every((at) => allowed(at, added)) || !unmatched.every((at) => allowed(at, gone))) return false
  for (const [program, drop] of [[before, unmatched], [after, headOnly]] as const) {
    const emptied = new Set<ImportDeclaration>()
    for (const { declaration, specifier } of drop) {
      declaration.specifiers = declaration.specifiers.filter((candidate) => candidate !== specifier)
      if (declaration.specifiers.length === 0) emptied.add(declaration)
    }
    program.body = program.body.filter((node) => node.type !== 'ImportDeclaration' || !emptied.has(node))
  }
  return true
}

/**
 * The entries `head` adds, changes and removes against `base`, by route; `undefined` when the files differ by anything
 * else (a kept entry moved or changed as code the reading does not show, an entry added, changed or removed holding a
 * key the reading passes over, another import or statement, a comment), or either side does not read as a
 * `defineNavigation()` definition.
 */
export function navigationEntryChanges(base: string, head: string, path: string): NavigationEntryChanges | undefined {
  const [before, after] = [readSide(base, path), readSide(head, path)]
  if (!before || !after || !sameComments(before.ast, base, after.ast, head)) return undefined
  const kept = [...before.entries.keys()].filter((route) => after.entries.has(route))
  if (JSON.stringify(kept) !== JSON.stringify([...after.entries.keys()].filter((route) => before.entries.has(route)))) return undefined

  const changes: NavigationEntryChanges = { added: [], changed: [], removed: [] }
  const locals = { gone: new Set<string>(), added: new Set<string>(), kept: new Set<string>() }
  const note = (set: Set<string>, entry: NavigationFileEntry): void => {
    const local = localOf(entry)
    if (local !== undefined) set.add(local)
  }
  for (const [route, { entry, element, reading: to }] of after.entries) {
    const was = before.entries.get(route)
    if (was === undefined) {
      if (!plainEntry(element)) return undefined
      changes.added.push(to)
      note(locals.added, entry)
      continue
    }
    if (sameReading(was.reading, to)) {
      // The same entry written as other code is an edit the entries do not say.
      if (canonicalSyntax(was.element) !== canonicalSyntax(element)) return undefined
      note(locals.kept, was.entry)
      note(locals.kept, entry)
      continue
    }
    if (!plainEntry(element) || !plainEntry(was.element)) return undefined
    changes.changed.push({ base: was.reading, head: to })
    note(locals.gone, was.entry)
    note(locals.added, entry)
  }
  for (const [route, { entry, element, reading: from }] of before.entries) {
    if (after.entries.has(route)) continue
    if (!plainEntry(element)) return undefined
    changes.removed.push(from)
    note(locals.gone, entry)
  }

  before.list.elements = []
  after.list.elements = []
  if (!dropEntryImports(before.ast.program, after.ast.program, locals.gone, locals.added, locals.kept)) return undefined
  return canonicalSyntax(after.ast.program) === canonicalSyntax(before.ast.program) ? changes : undefined
}
