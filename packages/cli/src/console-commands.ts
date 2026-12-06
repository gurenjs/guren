import { resolve } from 'node:path'
import type { ClassDeclaration, ClassExpression, Statement } from '@babel/types'
import { parseSignature } from '@guren/server'

import { literalString, memberKeyName, referencedIdentifiers, walk } from './ast-walk'
import { discoverCommandFiles, isDefinitelyAbsent, moduleNameFor, toPosixRelative } from './discovery'
import type { ParseCache } from './parse-cache'
import { importsByLocal, specifierBase, withoutExtension } from './schema-binding'

export const CONSOLE_ENTRY = 'src/console.ts'

export interface AppConsoleCommand {
  /** `null` for a class that is no top-level declaration with a name: a class expression, an anonymous default. */
  className: string | null
  /** App-relative. */
  file: string
  module: string | null
  /** The name its `static signature` registers; `undefined` when that is no string literal naming a command. */
  name: string | undefined
  /** Whether `src/console.ts` imports the class from its file and uses it as a value; `undefined` when the entry did not parse or nothing binds the class. */
  registered: boolean | undefined
}

/**
 * The console commands an application declares, read from source (RFC 0046 §3): every `static signature`
 * a file under an `app/Console/Commands` declares, an `index` file included, in the project root and each
 * module. A lower bound: a command a package registers, or one inheriting its signature, is not seen.
 */
export interface AppConsoleCommands {
  commands: AppConsoleCommand[]
  /** Command files that did not parse, app-relative. */
  unparsed: string[]
  /** Whether `src/console.ts` exists; `unparsed` when it does and could not be read. */
  entry: 'present' | 'absent' | 'unparsed'
}

/** Why a command the reader found has no name, as a finding says it. */
export function unnamedCommandReason(command: Pick<AppConsoleCommand, 'className' | 'file'>): string {
  return `the static signature of ${command.className ?? 'a class'} in ${command.file} is not a string literal that names a command`
}

type ClassNode = ClassDeclaration | ClassExpression

/** Each top-level class declaration with the names the file exports it under, `default` for the default export. */
function topLevelClasses(body: readonly Statement[]): Map<ClassNode, Set<string>> {
  const classes = new Map<ClassNode, Set<string>>()
  const exportedAs = new Map<string, string[]>()
  const exportsLocal = (local: string, exported: string): void => void exportedAs.set(local, [...(exportedAs.get(local) ?? []), exported])
  for (const node of body) {
    if (node.type === 'ClassDeclaration') classes.set(node, new Set())
    if (node.type === 'ExportDefaultDeclaration') {
      if (node.declaration.type === 'ClassDeclaration') classes.set(node.declaration, new Set(['default']))
      if (node.declaration.type === 'Identifier') exportsLocal(node.declaration.name, 'default')
    }
    if (node.type !== 'ExportNamedDeclaration' || node.exportKind === 'type') continue
    if (node.declaration?.type === 'ClassDeclaration' && node.declaration.id) classes.set(node.declaration, new Set([node.declaration.id.name]))
    if (node.source) continue
    for (const specifier of node.specifiers) {
      if (specifier.type !== 'ExportSpecifier' || specifier.exportKind === 'type') continue
      exportsLocal(specifier.local.name, specifier.exported.type === 'Identifier' ? specifier.exported.name : specifier.exported.value)
    }
  }
  for (const [declaration, bindings] of classes) for (const exported of exportedAs.get(declaration.id?.name ?? '') ?? []) bindings.add(exported)
  return classes
}

/** The class's own `static signature`: its literal, `null` when it declares one that is no literal, `undefined` when it declares none. */
function ownSignature(declaration: ClassNode): string | null | undefined {
  const member = declaration.body.body.find((candidate) => {
    if (!('key' in candidate) || !('static' in candidate) || candidate.static !== true) return false
    // `static ['signature']` is the same property to the kernel.
    const literalKey = 'computed' in candidate && candidate.computed && candidate.key.type === 'StringLiteral' ? candidate.key.value : undefined
    return (memberKeyName(candidate) ?? literalKey) === 'signature'
  })
  if (!member) return undefined
  return member.type === 'ClassProperty' ? literalString(member.value) : null
}

/** Every signature the file declares, at any depth, by the class declaring it: a class nothing names still registers under one. */
function declaredSignatures(body: readonly Statement[]): Map<ClassNode, string | null> {
  const found = new Map<ClassNode, string | null>()
  walk(body, (node) => {
    if (node.type !== 'ClassDeclaration' && node.type !== 'ClassExpression') return
    const signature = ownSignature(node as unknown as ClassNode)
    if (signature !== undefined) found.set(node as unknown as ClassNode, signature)
  })

  const named = new Map<string, ClassNode>()
  for (const node of body) {
    const declaration = node.type === 'ExportNamedDeclaration' || node.type === 'ExportDefaultDeclaration' ? node.declaration : node
    if (declaration?.type === 'ClassDeclaration' && declaration.id) named.set(declaration.id.name, declaration)
    if (declaration?.type !== 'VariableDeclaration') continue
    for (const { id, init } of declaration.declarations) if (id.type === 'Identifier' && init?.type === 'ClassExpression') named.set(id.name, init)
  }
  // A top-level `X.signature = …` replaces what class `X` declares; one on anything else (a payload inside `handle()`) is no command's.
  for (const node of body) {
    if (node.type !== 'ExpressionStatement' || node.expression.type !== 'AssignmentExpression' || node.expression.operator !== '=') continue
    const { left, right } = node.expression
    if (left.type !== 'MemberExpression' || left.object.type !== 'Identifier') continue
    const key = left.computed ? (left.property.type === 'StringLiteral' ? left.property.value : undefined) : left.property.type === 'Identifier' ? left.property.name : undefined
    const assigned = named.get(left.object.name)
    if (key === 'signature' && assigned) found.set(assigned, literalString(right))
  }
  return found
}

function consoleName(signature: string): string | undefined {
  try {
    const { name } = parseSignature(signature)
    return name === '' ? undefined : name
  } catch {
    return undefined
  }
}

interface ConsoleEntrySource {
  /** Each value import of an app file: the file without its extension, the local name, and the export it binds. */
  imports: Array<{ target: string; local: string; imported: string }>
  /** The names the entry reads as values outside its imports: a mention in a string, a comment or a type is none. */
  used: ReadonlySet<string>
}

/** The names the statements bind themselves: one spelled like an import may be that local, so it shows no use of the import. */
function boundNames(statements: readonly Statement[]): Set<string> {
  const names = new Set<string>()
  const collect = (pattern: unknown): void =>
    walk(pattern, (node) => {
      if (node.type.startsWith('TS')) return false
      if (node.type === 'Identifier') names.add(node.name as string)
    })
  walk(statements, (node) => {
    if (Array.isArray(node.params)) collect(node.params)
    if (node.type === 'VariableDeclarator' || node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') collect(node.id)
    if (node.type === 'CatchClause') collect(node.param)
  })
  return names
}

async function readConsoleEntry(root: string, cache: ParseCache): Promise<ConsoleEntrySource | 'absent' | 'unparsed'> {
  const file = resolve(root, CONSOLE_ENTRY)
  const outcome = await cache.read(file)
  if (outcome.status !== 'parsed') return outcome.status === 'unreadable' && (await isDefinitelyAbsent(root, CONSOLE_ENTRY)) ? 'absent' : 'unparsed'
  const statements = outcome.ast.program.body
  const imports = [...importsByLocal(statements)].flatMap(([local, entry]) => {
    const base = entry.typeOnly || entry.kind === 'namespace' ? null : specifierBase(root, file, entry.source)
    return base === null ? [] : [{ target: withoutExtension(base), local, imported: entry.kind === 'default' ? 'default' : entry.imported }]
  })
  // An export list hands the class on and registers nothing.
  const live = statements.filter((node) => node.type !== 'ImportDeclaration' && !(node.type === 'ExportNamedDeclaration' && !node.declaration))
  const bound = boundNames(live)
  const used = new Set(live.flatMap((node) => referencedIdentifiers(node)).filter((name) => !bound.has(name)))
  return { imports, used }
}

export async function readAppConsoleCommands(root: string, cache: ParseCache): Promise<AppConsoleCommands> {
  // Every file, an `index` included: one that declares no signature contributes nothing.
  const [files, entry] = await Promise.all([discoverCommandFiles(root), readConsoleEntry(root, cache)])
  const commands: AppConsoleCommand[] = []
  const unparsed: string[] = []
  for (const file of files) {
    const outcome = await cache.read(file)
    const relative = toPosixRelative(root, file)
    if (outcome.status !== 'parsed') {
      unparsed.push(relative)
      continue
    }
    const target = withoutExtension(file)
    const bound = topLevelClasses(outcome.ast.program.body)
    for (const [declaration, signature] of declaredSignatures(outcome.ast.program.body)) {
      const bindings = bound.get(declaration)
      const registers = (source: ConsoleEntrySource): boolean => source.imports.some((imported) => imported.target === target && bindings!.has(imported.imported) && source.used.has(imported.local))
      const registered = bindings === undefined ? undefined : typeof entry === 'string' ? (entry === 'absent' ? false : undefined) : registers(entry)
      commands.push({
        className: bindings === undefined ? null : (declaration.id?.name ?? null),
        file: relative,
        module: moduleNameFor(root, file),
        name: signature === null ? undefined : consoleName(signature),
        registered,
      })
    }
  }
  commands.sort((a, b) => (a.file === b.file ? 0 : a.file < b.file ? -1 : 1))
  return { commands, unparsed: unparsed.sort(), entry: typeof entry === 'string' ? entry : 'present' }
}
