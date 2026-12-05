import { consoleCommandName } from '../console-name'
import { judgePlanCommand } from './command-allowlist'
import { canonicalCall } from './command-files'
import { PLAN_GENERATOR_TARGETS, readPlanGeneratorCall } from './command-targets'

/**
 * The console command a `commands` element writes, which a behaviour's `command` runs (RFC 0046 §3).
 * `unread` is why the call gives no name: `refused` by the allowlist, a `generator` other than
 * `make:command`, `words` outside the one form this reader and the registry's parser read alike, or a
 * `module`, whose kernel registration goes through `defineModule({ commands })`, which no reader follows yet.
 */
export type PlanConsoleCommand = { name: string } | { unread: 'refused' | 'generator' | 'words' | 'module' }

const BOOLEAN_FLAGS = ['force', 'f'] as const
const SIGNATURE_FLAG = /^(?:--command|-c)(?:=|$)/u
const MODULE_FLAG = /^(?:--module|-M)(?:=|$)/u

export function readPlanConsoleCommand(command: string): PlanConsoleCommand {
  const verdict = judgePlanCommand(command)
  if (!verdict.allowed) return { unread: 'refused' }
  const rule = PLAN_GENERATOR_TARGETS[verdict.subcommand]
  if (verdict.subcommand !== 'make:command' || rule === undefined || typeof rule === 'string') return { unread: 'generator' }
  if (verdict.args.some((word) => MODULE_FLAG.test(word))) return { unread: 'module' }
  // The registry's parser reads a flag given twice as a list, which the generator joins into one signature.
  const signatures = verdict.args.filter((word) => SIGNATURE_FLAG.test(word)).length
  if (signatures > 1 || !canonicalCall({ valueFlags: rule.valueFlags, booleanFlags: BOOLEAN_FLAGS }, verdict.args)) return { unread: 'words' }
  const call = readPlanGeneratorCall(rule, verdict.args)
  const signature = call?.flags.get('command') ?? call?.flags.get('c')
  if (call?.name === undefined || signature === true) return { unread: 'words' }
  const name = consoleCommandName(call.name, signature)
  return name === '' ? { unread: 'words' } : { name }
}
