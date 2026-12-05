/**
 * A routes file whose edit only promotes routes from their prototype fixture (RFC 0040 §5): each registration's
 * `prototype` handler replaced by `[Controller, 'action']`, with a `bind` option and an `.agent()` call the fixture
 * left out, and the imports of what those name. Anything else in the file keeps it `source-edited`.
 */

import { posix } from 'node:path'

import type { CallExpression, Expression, File, ImportDeclaration, Node, ObjectExpression, ObjectProperty, Statement } from '@babel/types'

import { canonicalSyntax, referencedIdentifiers, sameComments } from '../ast-walk'
import { parseSourceFile } from '../parse-cache'

export interface RoutePromotion {
  /** Upper case, as a route record holds it. */
  method: string
  path: string
  /** The identifier the handler names as the controller, and the action it names. */
  controller: string
  action: string
}

const ROUTE_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'query'])
const FRAMEWORK_MODULES = new Set(['@guren/core', '@guren/server'])
// What a promotion may import: a root controller or model file, as the specifier resolves from the routes file.
const PROMOTION_DIRS = ['app/Http/Controllers/', 'app/Models/']

/** A registration `<router>.<method>(path, [options,] handler)`, whatever chain it sits in. */
function isRegistration(node: Node): node is CallExpression {
  if (node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression' || node.callee.computed) return false
  const property = node.callee.property
  return property.type === 'Identifier' && ROUTE_METHODS.has(property.name) && (node.arguments.length === 2 || node.arguments.length === 3) && node.arguments[0]?.type === 'StringLiteral'
}

/** Every registration in source order, read by a recursion of its own so the order is the one both sides share. */
function registrations(root: Node): CallExpression[] {
  const found: CallExpression[] = []
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const child of node) visit(child)
      return
    }
    if (!node || typeof node !== 'object' || typeof (node as { type?: unknown }).type !== 'string') return
    const value = node as Node
    for (const [key, child] of Object.entries(value)) {
      if (key === 'loc' || key === 'start' || key === 'end' || key.endsWith('Comments') || key === 'extra') continue
      visit(child)
    }
    if (isRegistration(value)) found.push(value)
  }
  visit(root)
  return found
}

/** The local name `prototype` is imported under from the framework; `undefined` with none or more than one. */
function prototypeLocal(ast: File): string | undefined {
  const locals = ast.program.body.flatMap((node) => {
    if (node.type !== 'ImportDeclaration' || node.importKind === 'type' || !FRAMEWORK_MODULES.has(node.source.value)) return []
    return node.specifiers.flatMap((specifier) =>
      specifier.type === 'ImportSpecifier' && specifier.importKind !== 'type' && specifier.imported.type === 'Identifier' && specifier.imported.name === 'prototype' ? [specifier.local.name] : [])
  })
  return locals.length === 1 ? locals[0] : undefined
}

/** The registration an `.agent()` call is chained onto, through `.name()` and `.middleware()`. */
function chainedRegistration(node: Expression, promoted: ReadonlySet<CallExpression>): CallExpression | undefined {
  let at: Node = node
  while (at.type === 'CallExpression' && at.callee.type === 'MemberExpression') {
    if (promoted.has(at)) return at
    at = at.callee.object
  }
  return undefined
}

/** A value that runs nothing when evaluated: literals, names, and arrays and objects of them under plain keys. */
function inert(node: Node | null | undefined): boolean {
  if (!node) return false
  switch (node.type) {
    case 'StringLiteral':
    case 'NumericLiteral':
    case 'BooleanLiteral':
    case 'NullLiteral':
    case 'Identifier':
      return true
    case 'TemplateLiteral':
      return node.expressions.length === 0
    case 'ArrayExpression':
      return node.elements.every((element) => element !== null && element.type !== 'SpreadElement' && inert(element))
    case 'ObjectExpression':
      return node.properties.every((property) => plainProperty(property) && inert(property.value))
    default:
      return false
  }
}

function plainProperty(property: ObjectExpression['properties'][number]): property is ObjectProperty {
  return property.type === 'ObjectProperty' && !property.computed && (property.key.type === 'Identifier' || property.key.type === 'StringLiteral')
}

const keyName = (property: ObjectProperty): string => (property.key as { name?: string; value?: string }).name ?? (property.key as { value: string }).value

/** `node` with every inert `.agent(…)` chained onto a promoted registration taken off, in place. */
function withoutAgent(node: unknown, promoted: ReadonlySet<CallExpression>): unknown {
  if (Array.isArray(node)) return node.map((child) => withoutAgent(child, promoted))
  if (!node || typeof node !== 'object') return node
  const value = node as Record<string, unknown>
  if (value.type === 'CallExpression') {
    const call = value as unknown as CallExpression
    const callee = call.callee
    if (callee.type === 'MemberExpression' && !callee.computed && callee.property.type === 'Identifier' && callee.property.name === 'agent'
      && chainedRegistration(callee.object, promoted) !== undefined) {
      // An argument that ran code would be an edit the route's record cannot show; it stays and fails the comparison.
      if (call.arguments.length === 1 && inert(call.arguments[0])) return withoutAgent(callee.object, promoted)
    }
  }
  for (const [key, child] of Object.entries(value)) {
    if (key === 'loc' || key.endsWith('Comments')) continue
    value[key] = withoutAgent(child, promoted)
  }
  return value
}

/**
 * The options a promotion adds taken off: `bind`, each parameter under a plain key to a model name or to
 * `[Model, 'column']` as the scaffold writes a keyed binding, and an inert `agent`. The model names are returned;
 * `undefined` when either holds anything else.
 */
function promotionOptions(options: ObjectExpression): { names: string[]; rest: ObjectExpression['properties'] } | undefined {
  const names: string[] = []
  const rest: ObjectExpression['properties'] = []
  for (const property of options.properties) {
    const key = plainProperty(property) ? keyName(property) : undefined
    if (key === 'agent') {
      if (!inert((property as ObjectProperty).value)) return undefined
      continue
    }
    if (key !== 'bind') {
      rest.push(property)
      continue
    }
    const value = (property as ObjectProperty).value
    if (value.type !== 'ObjectExpression') return undefined
    for (const entry of value.properties) {
      if (!plainProperty(entry)) return undefined
      const model = entry.value.type === 'Identifier' ? entry.value
        : entry.value.type === 'ArrayExpression' && entry.value.elements.length === 2 && entry.value.elements[1]?.type === 'StringLiteral' && entry.value.elements[0]?.type === 'Identifier' ? entry.value.elements[0]
          : undefined
      if (!model) return undefined
      names.push(model.name)
    }
  }
  return { names, rest }
}

/**
 * The promotions `head` makes of `base`'s fixture routes, in source order; `undefined` when the files differ by
 * anything else, either does not parse, or the comments differ. An added import binds only a promoted controller or a
 * bound model, from the application's controller or model files, and no name the base reads.
 */
export function routePromotions(base: string, head: string, path: string): RoutePromotion[] | undefined {
  const [before, after] = [parseSourceFile(base, path), parseSourceFile(head, path)]
  if (!before || !after || !sameComments(before, base, after, head)) return undefined
  const local = prototypeLocal(before)
  if (local === undefined) return undefined
  const [baseCalls, headCalls] = [registrations(before.program), registrations(after.program)]
  if (baseCalls.length !== headCalls.length) return undefined

  const promotions: RoutePromotion[] = []
  const promoted = new Set<CallExpression>()
  const promotedBase = new Set<CallExpression>()
  const importable = new Set<string>()
  for (const [index, call] of headCalls.entries()) {
    const was = baseCalls[index]!
    const [handler, previous] = [call.arguments.at(-1), was.arguments.at(-1)]
    if (previous?.type !== 'Identifier' || previous.name !== local || handler?.type !== 'ArrayExpression') continue
    const [controller, action] = handler.elements
    if (handler.elements.length !== 2 || controller?.type !== 'Identifier' || action?.type !== 'StringLiteral') return undefined
    const property = (call.callee as Extract<CallExpression['callee'], { type: 'MemberExpression' }>).property as { name: string }
    promotions.push({ method: property.name.toUpperCase(), path: (call.arguments[0] as { value: string }).value, controller: controller.name, action: action.value })
    importable.add(controller.name)
    promoted.add(call)
    promotedBase.add(was)
    call.arguments[call.arguments.length - 1] = { ...previous }
    // The fixture registration has no binding or tool: the options go, and with them an options object that held nothing else.
    const options = call.arguments.length === 3 ? call.arguments[1] : undefined
    if (options?.type === 'ObjectExpression') {
      const bound = promotionOptions(options)
      if (!bound) return undefined
      for (const name of bound.names) importable.add(name)
      options.properties = bound.rest
      if (bound.rest.length === 0 && was.arguments.length === 2) call.arguments.splice(1, 1)
    }
  }
  if (promotions.length === 0) return undefined
  // The agent metadata is the route record's to compare, on either side.
  withoutAgent(after.program, promoted)
  withoutAgent(before.program, promotedBase)

  const kept = new Set(before.program.body.filter((node) => node.type === 'ImportDeclaration').map((node) => canonicalSyntax(node)))
  const read = new Set(referencedIdentifiers(before.program))
  const body: Statement[] = []
  for (const node of after.program.body) {
    // The framework import is compared whole below, against the base less its `prototype` binding.
    if (node.type !== 'ImportDeclaration' || kept.has(canonicalSyntax(node)) || FRAMEWORK_MODULES.has(node.source.value)) {
      body.push(node)
      continue
    }
    if (!importsForPromotion(node, importable, read, local, path)) return undefined
  }
  after.program.body = body
  // The `prototype` binding goes once nothing is on a fixture; one still in use stays in the head as in the base.
  if (prototypeLocal(after) === undefined) withoutPrototypeImport(before, local)
  return canonicalSyntax(after.program) === canonicalSyntax(before.program) ? promotions : undefined
}

/** An added import declaration of the controllers and models the promotions name, and nothing else. */
function importsForPromotion(node: ImportDeclaration, importable: ReadonlySet<string>, read: ReadonlySet<string>, local: string, path: string): boolean {
  if (node.importKind === 'type' || node.specifiers.length === 0) return false
  const specifier = node.source.value
  const resolved = specifier.startsWith('@/') ? posix.normalize(specifier.slice(2)) : specifier.startsWith('./') || specifier.startsWith('../') ? posix.join(posix.dirname(path), specifier) : undefined
  if (resolved === undefined || !PROMOTION_DIRS.some((dir) => resolved.startsWith(dir))) return false
  return node.specifiers.every((specifier) => {
    if (specifier.type === 'ImportNamespaceSpecifier' || (specifier.type === 'ImportSpecifier' && specifier.importKind === 'type')) return false
    const name = specifier.local.name
    return name !== local && importable.has(name) && !read.has(name)
  })
}

/** The base without its `prototype` specifier, its declaration gone when that was all it held. */
function withoutPrototypeImport(ast: File, local: string): void {
  ast.program.body = ast.program.body.flatMap((node) => {
    if (node.type !== 'ImportDeclaration' || !FRAMEWORK_MODULES.has(node.source.value)) return [node]
    const specifiers = node.specifiers.filter((specifier) => specifier.local.name !== local)
    if (specifiers.length === node.specifiers.length) return [node]
    return specifiers.length === 0 ? [] : [{ ...node, specifiers }]
  })
}
