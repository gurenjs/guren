import { resolve } from 'node:path'

import { defineCommand } from '../define-command'
import { factoryStatus, formatFactoryStatus } from '../factory-status'

export const factoryStatusCommand = defineCommand({
  meta: {
    name: 'factory:status',
    description: 'Report, per stage of the line (RFC 0040 §2), whether the application has what the line needs there: ready, partial, missing or unknown, with what was read and the command that fixes it. Writes no file; the review stage introspects the app; --remote reads the default branch\'s rules through gh.',
  },
  args: {
    remote: { type: 'boolean', description: 'Read the repository\'s rules on GitHub through gh for the merge stage.' },
    json: { type: 'boolean', description: 'Print the report as JSON.' },
    app: { type: 'string', description: 'The application root, when not the current directory.' },
  },
  async run({ args }) {
    const report = await factoryStatus(resolve(args.app ?? process.cwd()), { remote: args.remote === true })
    console.log(args.json ? JSON.stringify(report, null, 2) : formatFactoryStatus(report))
  },
})
