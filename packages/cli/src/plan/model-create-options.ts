/**
 * How a root model's `defineModel()` options reshape its create payload (`optionalOnCreate`,
 * `requireOnCreate`), which the tests scaffold writes a seeded row's `forceCreate()` against
 * (RFC 0048 §3). A base other than `AuthenticatableModel` may require fields of its own.
 */

import { discoverModelClasses, findDefineModelOption, findStaticClassProperty, stringArrayEntries } from '../model-parser'
import type { ParseCache } from '../parse-cache'
import type { SeedLiteral } from './seed-literals'

/** A model's create options and the fields its base adds to the create payload, or why they do not read. */
export type ModelCreateOptions = { optional: string[]; require: string[]; fields?: Record<string, SeedLiteral> } | { unreadable: string }

/** The fields each known base adds to the create payload, with the literal each takes: `AuthenticatableModel.createType` in `@guren/server`. */
const KNOWN_BASES: Record<string, Record<string, SeedLiteral>> = { AuthenticatableModel: { password: 'string' } }

/** Each root model's create options, by class name. */
export async function readModelCreateOptions(cwd: string, cache: ParseCache): Promise<Record<string, ModelCreateOptions>> {
  const options: Record<string, ModelCreateOptions> = {}
  for (const model of await discoverModelClasses(cwd, cache)) {
    if (model.module !== null) continue
    const decl = model.classDecl
    if (decl === null) {
      options[model.className] = { unreadable: `${model.className}'s class does not read` }
      continue
    }
    const list = (name: string): string[] | undefined => {
      if (findStaticClassProperty(decl, name)) return undefined
      const property = findDefineModelOption(decl, name)
      return property === null ? [] : stringArrayEntries(property.value)
    }
    const base = findDefineModelOption(decl, 'base')?.value
    const optional = list('optionalOnCreate')
    const require = list('requireOnCreate')
    const fields = base === undefined ? {} : base.type === 'Identifier' && Object.hasOwn(KNOWN_BASES, base.name) ? KNOWN_BASES[base.name] : undefined
    if (fields === undefined) options[model.className] = { unreadable: `${model.className}'s base may require fields of its own` }
    else if (optional === undefined || require === undefined) options[model.className] = { unreadable: `${model.className}'s optionalOnCreate or requireOnCreate does not read` }
    else options[model.className] = { optional, require, ...(Object.keys(fields).length > 0 ? { fields } : {}) }
  }
  return options
}
