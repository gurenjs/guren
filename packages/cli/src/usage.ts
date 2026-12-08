import { renderUsage } from 'citty'
import type { CommandDef } from 'citty'
import { consola } from 'consola'

/**
 * citty's `showUsage` with each line's trailing whitespace removed: citty 0.1.6 pads
 * every row's last column to the longest description, so one long description pads
 * every line of `guren --help`. A leaf module: `commands.ts` and `run-cli.ts` both import it.
 */
export async function showUsage(cmd: CommandDef<any>, parent?: CommandDef<any>): Promise<void> {
  try {
    // A code span closing the line (`USAGE` with no subcommands) ends in a space consola keeps once it drops the backticks.
    consola.log(`${(await renderUsage(cmd, parent)).replace(/[^\S\n]+(`?)$/gmu, '$1')}\n`)
  } catch (error) {
    consola.error(error)
  }
}
