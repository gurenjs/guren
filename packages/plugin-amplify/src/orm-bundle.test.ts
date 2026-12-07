import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DATABASE_DIALECTS, type DatabaseDialect } from '@guren/core/internal/deploy-build'
import { buildAmplifyOutput } from './build'

// Opt-in contract test (GUREN_TEST_BUNDLE=1, network; the nightly canary sets it):
// `amplify:build` bundles an `@guren/orm` app with only its own database client,
// as the Lambda and Vercel probes check for their builds. Amplify refuses SQLite,
// so the dialects these cases declare leave it out.
const enabled = process.env.GUREN_TEST_BUNDLE === '1'

/** The clients of dialects a Postgres app never uses, and the dev-only modules the build stubs. */
const ABSENT_PACKAGES = ['mysql2', '@aws-sdk', 'vite', '@guren/cli']

const SERVER_BUNDLE = '.amplify/compute/web/app/config/server.js'

function run(cmd: string[], cwd: string): { exitCode: number; output: string } {
  const result = Bun.spawnSync({ cmd, cwd, stdout: 'pipe', stderr: 'pipe' })
  return { exitCode: result.exitCode, output: `${result.stdout.toString()}${result.stderr.toString()}` }
}

describe.skipIf(!enabled)('amplify:build bundles an app importing @guren/orm', () => {
  let root: string

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'guren-amplify-bundle-'))
    mkdirSync(join(root, 'src'), { recursive: true })
    mkdirSync(join(root, 'config'), { recursive: true })

    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ name: 'amplify-bundle-probe', type: 'module', private: true }),
    )

    // A tarball, not `file:`: a linked package resolves into this repository's
    // node_modules, where every database client is installed.
    const packed = run(['bun', 'pm', 'pack', '--destination', root], new URL('../../orm', import.meta.url).pathname)
    if (packed.exitCode !== 0) {
      throw new Error(`bundle probe could not pack @guren/orm:\n${packed.output}`)
    }
    const tarball = readdirSync(root).find((file) => file.endsWith('.tgz'))
    if (!tarball) {
      throw new Error(`bundle probe found no tarball in ${root}`)
    }

    const install = run(['bun', 'add', join(root, tarball), 'postgres'], root)
    if (install.exitCode !== 0) {
      throw new Error(`bundle probe setup failed to install @guren/orm:\n${install.output}`)
    }

    for (const client of ABSENT_PACKAGES) {
      rmSync(join(root, 'node_modules', client), { recursive: true, force: true })
      if (existsSync(join(root, 'node_modules', client))) {
        throw new Error(`bundle probe still has ${client} installed; the test would pass vacuously`)
      }
    }

    writeFileSync(
      join(root, 'config/database.ts'),
      "import { createPostgresDatabase } from '@guren/orm'\n\n"
        + 'export const { getDatabase, configureOrm } = createPostgresDatabase({\n'
        + "  connectionString: () => process.env.DATABASE_URL ?? 'postgres://localhost/probe',\n"
        + '})\n',
    )

    // The dev-only imports stand in for the ones Guren's own graph makes; a
    // bundler follows a literal dynamic import whatever the branch.
    writeFileSync(
      join(root, 'src/amplify.ts'),
      "import { getDatabase } from '../config/database'\n"
        + "import { createConnection } from 'mysql2/promise'\n"
        + "import { createConnection as createCallbackConnection } from 'mysql2'\n\n"
        + 'export const http = async () => new Response(String(typeof (await getDatabase())))\n\n'
        + 'export const devOnly = async () => [\n'
        + "  await import('vite'),\n"
        + "  await import('@guren/cli'),\n"
        + ']\n\n'
        + 'export const mysqlRaw = () => [typeof createConnection, typeof createCallbackConnection]\n',
    )

    writeFileSync(
      join(root, 'src/amplify-unlisted.ts'),
      "import { notExportedByTheStub } from 'mysql2/promise'\n\n"
        + 'export const http = async () => new Response(String(notExportedByTheStub))\n',
    )
  })

  afterAll(() => {
    if (root) rmSync(root, { recursive: true, force: true })
  })

  async function bundle(dialects?: readonly DatabaseDialect[]): Promise<string> {
    await buildAmplifyOutput({ rootDir: root, skipAppBuild: true, databaseDialects: dialects })
    return readFileSync(join(root, SERVER_BUNDLE), 'utf8')
  }

  test(
    "should bundle a Postgres app that never installed the other dialects' clients",
    async () => {
      const bundled = await bundle()

      // Stubbing the client the app uses would build clean and never reach its database.
      expect(bundled).toContain('class PostgresError')
    },
    120_000,
  )

  test(
    'should let application code import a name other than createPool from the stubbed client',
    async () => {
      const bundled = await bundle(['postgres'])

      expect(bundled).toContain('function createConnection')
    },
    120_000,
  )

  test(
    'should name the dialects and the --database value when an import misses the stub',
    async () => {
      const attempt = buildAmplifyOutput({
        rootDir: root,
        skipAppBuild: true,
        entrypoint: join(root, 'src/amplify-unlisted.ts'),
      })

      await expect(attempt).rejects.toThrow(/"mysql2\/promise" is a stub in this bundle.*--database postgres,mysql/s)
    },
    120_000,
  )

  test(
    'should still fail to resolve an uninstalled client the app claims to use',
    async () => {
      // The mutation check: declaring every dialect Amplify accepts leaves mysql2
      // unstubbed. If this passed, the fixture would not be reaching mysql2 at all.
      const attempt = bundle(DATABASE_DIALECTS.filter((dialect) => dialect !== 'sqlite'))

      await expect(attempt).rejects.toThrow(/Could not resolve.*mysql2/s)
    },
    120_000,
  )

  test(
    'should stub the Postgres client too once the app declares only another dialect',
    async () => {
      // Without this, "postgres survives" is equally consistent with stubbing being off.
      // The remaining dialects (aws-data-api, d1) install no client the probe lacks.
      const bundled = await bundle(DATABASE_DIALECTS.filter((dialect) => !['sqlite', 'postgres', 'mysql'].includes(dialect)))

      expect(bundled).not.toContain('class PostgresError')
    },
    120_000,
  )
})
