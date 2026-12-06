/**
 * How a generator call in a plan's `commands` is read into its name and flags (RFC 0030 §2). A leaf:
 * the readers of what a call writes (`command-targets.ts`, `command-files.ts`, `console-command.ts`)
 * all place its words through here, and `app-targets.ts` reaches one of them.
 */

export interface PlanGeneratorCall {
  /** The positional argument, absent for a generator that takes none. */
  name?: string
  flags: ReadonlyMap<string, string | true>
}

/** What the word reader needs of a generator: which flags take a value, and whether it takes a name. */
export interface PlanGeneratorWords {
  /** Every flag the registry declares as taking a value, aliases included: the word after one is its value. */
  valueFlags: readonly string[]
  positional: boolean
}

/** The positional and flags as the registry's parser reads them; `undefined` when a word cannot be placed. */
export function readPlanGeneratorCall(rule: PlanGeneratorWords, args: readonly string[]): PlanGeneratorCall | undefined {
  const flags = new Map<string, string | true>()
  const positionals: string[] = []
  for (let index = 0; index < args.length; index += 1) {
    const word = args[index]!
    if (!word.startsWith('-')) {
      positionals.push(word)
      continue
    }
    const body = word.replace(/^--?/u, '')
    const equals = body.indexOf('=')
    if (equals !== -1) {
      flags.set(body.slice(0, equals), body.slice(equals + 1))
    } else if (rule.valueFlags.includes(body)) {
      const value = args[index + 1]
      if (value === undefined) return undefined
      flags.set(body, value)
      index += 1
    } else {
      flags.set(body, true)
    }
  }
  if (!rule.positional) return { flags }
  const [name] = positionals
  return name === undefined || name === '' ? undefined : { name, flags }
}

const NAME_WORD = /^[A-Za-z][A-Za-z0-9_-]*$/u
const FLAG_WORD = /^(?:--([a-z][a-z-]*)|-([A-Za-z]))(?:=(.*))?$/su
const VALUE_WORD = /^[^\s'"`-][^\s'"`]*$/u

/**
 * Whether the call has the one form the reader and the registry's parser read alike: the name first, then
 * flags the generator takes, a value flag's value in the same word after `=` or in the next word, a boolean
 * followed by another flag or by nothing. A second parser cannot follow every spelling the first accepts
 * (an empty word after a boolean is its value there), so any other form declares nothing.
 */
export function canonicalCall(rule: { valueFlags: readonly string[]; booleanFlags: readonly string[] }, args: readonly string[]): boolean {
  if (args.length === 0 || !NAME_WORD.test(args[0]!)) return false
  for (let index = 1; index < args.length; index += 1) {
    const shape = FLAG_WORD.exec(args[index]!)
    if (!shape) return false
    const flag = shape[1] ?? shape[2]!
    const inline = shape[3]
    if (rule.valueFlags.includes(flag)) {
      if (inline !== undefined) {
        if (!VALUE_WORD.test(inline)) return false
        continue
      }
      if (!VALUE_WORD.test(args[index + 1] ?? '')) return false
      index += 1
    } else if (!rule.booleanFlags.includes(flag) || inline !== undefined || (index + 1 < args.length && !FLAG_WORD.test(args[index + 1]!))) {
      return false
    }
  }
  return true
}
