import { parseSignature } from '@guren/server'

import { ensureSuffix, kebabCase, resourceName } from './utils'

export const CONSOLE_COMMANDS_DIR = 'app/Console/Commands'

/** The file `make:command` writes a class into, app-relative. */
export function commandClassFile(className: string): string {
  return `${CONSOLE_COMMANDS_DIR}/${className}.ts`
}

/** The class `make:command <name>` writes. */
export function commandClassName(name: string): string {
  return ensureSuffix(resourceName(name).className, 'Command')
}

/** The `static signature` `make:command` writes: `--command` as given, else the kebab-cased class name without `Command`. */
export function commandSignature(className: string, command: string | undefined): string {
  return command ?? kebabCase(className.replace(/Command$/, ''))
}

/**
 * The name a kernel registers the command `make:command <name> [--command <signature>]` writes under.
 * The generator and the plan's reader of a behaviour's `command` both derive it here (RFC 0046 §3).
 */
export function consoleCommandName(name: string, command?: string): string {
  return parseSignature(commandSignature(commandClassName(name), command)).name
}
