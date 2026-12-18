/**
 * What `plan:scaffold` adds to files a step wrote before a revision (RFC 0030 §5): the routes, validators and
 * data type fields the revised plan has and the file lacks, placed by reading the file, never by rewriting it.
 * Pure: every function takes the file as it is on disk and the partial output the emitter wrote for the additions.
 */
import type { ExportNamedDeclaration, File, ImportDeclaration, Node, Statement } from '@babel/types'

import { parseSourceFile } from '../parse-cache'
import { ensureNamedImports, insertImport } from '../patch-helpers'
import { escapeRegExp } from '../utils'

export type MergeResult = { content: string } | { reason: string }

function parse(source: string, path: string): File | undefined {
  return parseSourceFile(source, path) ?? undefined
}

/** Every string a `name:` key holds in an object literal passed to a call: the route names a routes file registers. */
export function registeredRouteNames(source: string, path: string): Set<string> | undefined {
  const ast = parse(source, path)
  if (!ast) return undefined
  const names = new Set<string>()
  const visit = (node: unknown): void => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const child of node) visit(child)
      return
    }
    const value = node as Node
    if (value.type === 'CallExpression') {
      for (const argument of value.arguments) {
        if (argument.type !== 'ObjectExpression') continue
        for (const property of argument.properties) {
          if (property.type !== 'ObjectProperty' || property.computed || property.value.type !== 'StringLiteral') continue
          const key = property.key.type === 'Identifier' ? property.key.name : property.key.type === 'StringLiteral' ? property.key.value : undefined
          if (key === 'name') names.add(property.value.value)
        }
      }
    }
    for (const [key, child] of Object.entries(value)) if (key !== 'loc' && !key.endsWith('Comments')) visit(child)
  }
  visit(ast.program)
  return names
}

/** The names a module exports, by its `export` declarations. */
export function exportedBindings(source: string, path: string): Set<string> | undefined {
  const ast = parse(source, path)
  if (!ast) return undefined
  const names = new Set<string>()
  for (const statement of ast.program.body) {
    if (statement.type !== 'ExportNamedDeclaration') continue
    const { declaration } = statement
    if (declaration?.type === 'VariableDeclaration') {
      for (const declarator of declaration.declarations) if (declarator.id.type === 'Identifier') names.add(declarator.id.name)
    } else if (declaration && 'id' in declaration && declaration.id?.type === 'Identifier') names.add(declaration.id.name)
    for (const specifier of statement.specifiers) {
      if (specifier.type === 'ExportSpecifier') names.add(specifier.exported.type === 'Identifier' ? specifier.exported.name : specifier.exported.value)
    }
  }
  return names
}

/** The member names of the interface or object type alias `name` declares, `undefined` when it declares neither. */
export function typeMembers(source: string, path: string, name: string): Set<string> | undefined {
  const body = typeBody(parse(source, path), name)
  if (!body) return undefined
  return new Set(body.members.flatMap((member) => memberName(member) ?? []))
}

type TypeBody = { start: number; end: number; members: Node[] }

function typeBody(ast: File | undefined, name: string): TypeBody | undefined {
  for (const statement of ast?.program.body ?? []) {
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement
    if (declaration?.type === 'TSInterfaceDeclaration' && declaration.id.name === name) {
      return { start: declaration.body.start!, end: declaration.body.end!, members: declaration.body.body }
    }
    if (declaration?.type === 'TSTypeAliasDeclaration' && declaration.id.name === name && declaration.typeAnnotation.type === 'TSTypeLiteral') {
      return { start: declaration.typeAnnotation.start!, end: declaration.typeAnnotation.end!, members: declaration.typeAnnotation.members }
    }
  }
  return undefined
}

function memberName(member: Node): string | undefined {
  if (member.type !== 'TSPropertySignature' || member.computed) return undefined
  return member.key.type === 'Identifier' ? member.key.name : member.key.type === 'StringLiteral' ? member.key.value : undefined
}

function lineStart(source: string, offset: number): number {
  return source.lastIndexOf('\n', offset - 1) + 1
}

function indentOf(source: string, offset: number): string {
  const start = lineStart(source, offset)
  return /^[ \t]*/u.exec(source.slice(start))![0]
}

/** Splices each insertion in, the latest offset first, so an earlier one stays where it was read. */
function splice(source: string, insertions: ReadonlyArray<{ at: number; text: string }>): string {
  let content = source
  for (const { at, text } of [...insertions].sort((a, b) => b.at - a.at)) content = `${content.slice(0, at)}${text}${content.slice(at)}`
  return content
}

/** The partial file's imports merged into `content`: named ones name by name, any other form whole unless each name it binds is imported already. */
function mergeImports(content: string, imports: readonly ImportDeclaration[], partial: string): MergeResult {
  let merged = content
  for (const declaration of imports) {
    const locals = declaration.specifiers.map((specifier) => specifier.local.name)
    const named = declaration.importKind !== 'type' && declaration.specifiers.every((specifier) => specifier.type === 'ImportSpecifier')
    const importsSpecifier = new RegExp(`from\\s*['"]${escapeRegExp(declaration.source.value)}['"]`, 'u').test(merged)
    if (named && locals.length > 0 && importsSpecifier) {
      const names = declaration.specifiers.map((specifier) => (specifier.type === 'ImportSpecifier' && specifier.importKind === 'type' ? `type ${specifier.local.name}` : specifier.local.name))
      merged = ensureNamedImports(merged, declaration.source.value, names)
      continue
    }
    const importLines = merged.split('\n').filter((line) => line.trimStart().startsWith('import ')).join('\n')
    if (locals.length > 0 && locals.every((name) => new RegExp(`\\b${name}\\b`, 'u').test(importLines))) continue
    merged = insertImport(merged, partial.slice(declaration.start!, declaration.end!)) ?? merged
  }
  return { content: merged }
}

/** The name a route statement registers, read off its call chain. */
function statementRouteName(statement: Statement, source: string, path: string): string | undefined {
  const names = registeredRouteNames(source.slice(statement.start!, statement.end!), path)
  return names?.size === 1 ? [...names][0] : undefined
}

function registrarBody(ast: File, registrar: string): Extract<Statement, { type: 'BlockStatement' }> | undefined {
  for (const statement of ast.program.body) {
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement
    if (declaration?.type === 'FunctionDeclaration' && declaration.id?.name === registrar) return declaration.body
  }
  return undefined
}

function declaredNames(statements: readonly Statement[]): Set<string> {
  const names = new Set<string>()
  for (const statement of statements) {
    if (statement.type !== 'VariableDeclaration') continue
    for (const declarator of statement.declarations) if (declarator.id.type === 'Identifier') names.add(declarator.id.name)
  }
  return names
}

/**
 * The routes of `partial` (a routes file the emitter wrote for the added routes alone) placed into the registrar
 * `existing` declares: each before the first registered route the plan lists after it, else at the end, since a
 * route registered after an overlapping one never answers. A router alias the partial declares and the file lacks
 * goes first in the body.
 */
export function mergeRoutesSource(existing: string, partial: string, path: string, registrar: string, order: readonly string[]): MergeResult {
  const ast = parse(existing, path)
  const added = parse(partial, path)
  if (!ast || !added) return { reason: `${path} does not parse` }
  const body = registrarBody(ast, registrar)
  const addedBody = registrarBody(added, registrar)
  if (!body || !addedBody) return { reason: `${path} declares no function ${registrar} to register the routes in` }

  const known = declaredNames(body.body)
  const rank = (name: string | undefined): number => (name === undefined ? -1 : order.indexOf(name))
  const placed = body.body.map((statement) => ({ statement, rank: rank(statementRouteName(statement, existing, path)) }))
  const indent = body.body[0] ? indentOf(existing, body.body[0].start!) : '  '
  const closing = lineStart(existing, body.end! - 1)
  const insertions: Array<{ at: number; text: string }> = []
  for (const statement of addedBody.body) {
    const text = partial.slice(statement.start!, statement.end!)
    if (statement.type === 'VariableDeclaration') {
      if ([...declaredNames([statement])].some((name) => !known.has(name))) insertions.push({ at: body.start! + 1, text: `\n${indent}${text}` })
      continue
    }
    const own = rank(statementRouteName(statement, partial, path))
    const before = placed.find((entry) => entry.rank > own)?.statement
    const at = before ? lineStart(existing, before.start!) : closing
    insertions.push({ at, text: `${indent}${text}\n` })
  }
  const content = splice(existing, insertions)
  return mergeImports(content, added.program.body.filter((statement): statement is ImportDeclaration => statement.type === 'ImportDeclaration'), partial)
}

/** The exports of `partial` (a validator file written for the added validators alone) appended to `existing`. */
export function mergeExportsSource(existing: string, partial: string, path: string): MergeResult {
  const added = parse(partial, path)
  if (!added || !parse(existing, path)) return { reason: `${path} does not parse` }
  const exports = added.program.body.filter((statement): statement is ExportNamedDeclaration => statement.type === 'ExportNamedDeclaration')
  const text = exports.map((statement) => partial.slice(statement.start!, statement.end!)).join('\n\n')
  const content = `${existing.replace(/\s*$/u, '')}\n\n${text}\n`
  return mergeImports(content, added.program.body.filter((statement): statement is ImportDeclaration => statement.type === 'ImportDeclaration'), partial)
}

/** The members of type `name` in `partial` that `existing` declares no member of that name for, added at the end of its body. */
export function mergeTypeMembers(existing: string, partial: string, path: string, name: string): MergeResult & { added?: string[] } {
  const body = typeBody(parse(existing, path), name)
  const addedBody = typeBody(parse(partial, path), name)
  if (!body || !addedBody) return { reason: `${path} declares no interface or object type ${name} to add the fields to` }
  const present = new Set(body.members.flatMap((member) => memberName(member) ?? []))
  const missing = addedBody.members.filter((member) => {
    const key = memberName(member)
    return key !== undefined && !present.has(key)
  })
  if (missing.length === 0) return { content: existing, added: [] }
  const indent = body.members[0] ? indentOf(existing, body.members[0].start!) : '  '
  const text = missing.map((member) => `${indent}${partial.slice(member.start!, member.end!)}\n`).join('')
  return { content: splice(existing, [{ at: lineStart(existing, body.end! - 1), text }]), added: missing.map((member) => memberName(member)!) }
}
