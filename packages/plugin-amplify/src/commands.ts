import { defineCommand } from 'citty'
import { DATABASE_DIALECTS, parseDatabaseDialects } from '@guren/core/internal/deploy-build'
import { buildAmplifyOutput } from './build'

const amplifyBuild = defineCommand({
  meta: {
    name: 'amplify:build',
    description: 'Assemble an AWS Amplify deployment artifact (.amplify/) from the app build',
  },
  args: {
    root: {
      type: 'string',
      description: 'App root directory (defaults to the current working directory)',
    },
    'skip-app-build': {
      type: 'boolean',
      description: "Skip running the app's build script before assembling output",
    },
    database: {
      type: 'string',
      description:
        `Databases this app connects to (comma-separated: ${DATABASE_DIALECTS.join(', ')}). `
        + "Defaults to what config/database.ts declares; every other dialect's client is stubbed out of the bundle.",
    },
  },
  async run({ args }) {
    await buildAmplifyOutput({
      rootDir: args.root || process.cwd(),
      skipAppBuild: Boolean(args['skip-app-build']),
      databaseDialects: args.database ? parseDatabaseDialects(args.database, 'Amplify build') : undefined,
    })
  },
})

export default {
  'amplify:build': amplifyBuild,
}
