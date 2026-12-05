import { commandClassName, consoleCommandName } from '../console-name'
import { kebabCase } from '../utils'
import { judgePlanCommand } from './command-allowlist'
import { canonicalCall } from './command-files'
import { PLAN_GENERATOR_TARGETS, readPlanGeneratorCall } from './command-targets'

/**
 * The console command a `commands` element writes, which a behaviour's `command` runs (RFC 0046 §3):
 * the name a kernel registers it under, its class, and the module it is written into, if any.
 * `unread` is why the call gives none: `refused` by the allowlist, a `generator` other than
 * `make:command`, or `words` outside the one form this reader and the registry's parser read alike.
 */
export type PlanConsoleCommand =
  | { name: string; className: string; module: string | undefined }
  | { unread: 'refused' | 'generator' | 'words' }

const BOOLEAN_FLAGS = ['force', 'f'] as const
const LONG_FLAGS: Readonly<Record<string, string>> = { c: 'command', M: 'module', f: 'force' }
const FLAG_NAME = /^--?([A-Za-z][a-z-]*)(?:=|$)/u

export function readPlanConsoleCommand(command: string): PlanConsoleCommand {
  const verdict = judgePlanCommand(command)
  if (!verdict.allowed) return { unread: 'refused' }
  const rule = PLAN_GENERATOR_TARGETS[verdict.subcommand]
  if (verdict.subcommand !== 'make:command' || rule === undefined || typeof rule === 'string') return { unread: 'generator' }
  if (!canonicalCall({ valueFlags: rule.valueFlags, booleanFlags: BOOLEAN_FLAGS }, verdict.args)) return { unread: 'words' }
  // In that form every word opening with a dash is a flag. One given twice, under any spelling, the registry's parser reads as a list.
  const given = verdict.args.flatMap((word) => {
    const flag = FLAG_NAME.exec(word)?.[1]
    return flag === undefined ? [] : [LONG_FLAGS[flag] ?? flag]
  })
  const call = readPlanGeneratorCall(rule, verdict.args)
  if (new Set(given).size !== given.length || call?.name === undefined) return { unread: 'words' }
  const flag = (...names: string[]): string | undefined => names.map((name) => call.flags.get(name)).find((value) => typeof value === 'string')
  const name = consoleCommandName(call.name, flag('command', 'c'))
  if (name === '') return { unread: 'words' }
  const module = flag('module', 'M')
  return { name, className: commandClassName(call.name), module: module === undefined ? undefined : kebabCase(module) }
}
