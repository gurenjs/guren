import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { validateHostingManifest } from '@aws-amplifygen3/deployment-manifest'
import { awsSdkDependencies } from './aws-sdk'
import { buildAmplifyOutput } from './build'
import { HASHED_ASSET_CACHE_CONTROL } from './manifest'
import { buildDirFor, prepareWorkDir, publishArtifact } from './publish'

function writeJson(path: string, value: unknown): void {
  mkdirSync(resolve(path, '..'), { recursive: true })
  writeFileSync(path, JSON.stringify(value, null, 2))
}

function write(path: string, contents: string): void {
  mkdirSync(resolve(path, '..'), { recursive: true })
  writeFileSync(path, contents)
}

// The app entry reports what the wrapper set and what the bundle's
// `import.meta.url` reaches, instead of serving.
const PROBE_ENTRY = `import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const ssr = process.env.GUREN_INERTIA_SSR_ENTRY
console.log(JSON.stringify({
  runtime: process.env.GUREN_SERVERLESS_RUNTIME,
  nodeEnv: process.env.NODE_ENV,
  entry: process.env.GUREN_INERTIA_ENTRY,
  manifest: process.env.GUREN_VITE_MANIFEST !== undefined,
  ssrEntryExists: ssr ? existsSync(fileURLToPath(ssr)) : null,
  ssrManifestExists: process.env.GUREN_INERTIA_SSR_MANIFEST ? existsSync(process.env.GUREN_INERTIA_SSR_MANIFEST) : null,
  migrations: existsSync(fileURLToPath(new URL('../db/migrations', import.meta.url))),
}))
`

interface ScaffoldOptions {
  ssr?: boolean
  publicDir?: boolean
  database?: string
}

function scaffoldApp(root: string, options: ScaffoldOptions = {}): void {
  const { ssr = true, publicDir = true, database = 'createPostgresDatabase' } = options
  write(join(root, 'bunfig.toml'), '[install]\nauto = "disable"\n')
  writeJson(join(root, 'package.json'), { name: '@acme/demo-app', type: 'module' })
  write(join(root, 'src/amplify.ts'), PROBE_ENTRY)
  write(join(root, 'config/database.ts'), `export const database = ${database}\n`)
  write(join(root, 'db/migrations/20260101000000_init/migration.sql'), 'CREATE TABLE posts (id serial);\n')

  if (publicDir) {
    write(join(root, 'public/robots.txt'), 'User-agent: *\n')
    write(join(root, 'public/logo.svg'), '<svg/>\n')
    write(join(root, 'public/index.html'), '<!doctype html>\n')
    write(join(root, 'public/assets/app-Abc123.js'), 'console.log("client")\n')
    writeJson(join(root, 'public/assets/.vite/manifest.json'), {
      'resources/js/app.tsx': { file: 'app-Abc123.js', css: ['app-Def456.css'] },
    })
  }

  if (ssr) {
    write(join(root, '.guren/ssr/ssr-Xyz789.js'), 'export const render = () => ({ body: "", head: [] })\n')
    writeJson(join(root, '.guren/ssr/.vite/manifest.json'), { 'resources/js/ssr.tsx': { file: 'ssr-Xyz789.js' } })
  }
}

// Out of process: the bundle ends in a top-level await, and runs as the launcher would run it.
function runBundle(root: string): Record<string, unknown> {
  const result = Bun.spawnSync({
    cmd: [process.execPath, join(root, '.amplify/compute/web/app/config/server.js')],
    cwd: tmpdir(),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  expect(result.stderr.toString()).toBe('')
  expect(result.exitCode).toBe(0)
  return JSON.parse(result.stdout.toString()) as Record<string, unknown>
}

function readManifest(root: string) {
  return validateHostingManifest(JSON.parse(readFileSync(join(root, '.amplify/deployment-manifest.json'), 'utf8')))
}

describe('buildAmplifyOutput', () => {
  let root: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'guren-amplify-build-'))
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  test('should write a valid manifest with the app compute last and a Node 24 runtime', async () => {
    scaffoldApp(root)
    await buildAmplifyOutput({ rootDir: root, skipAppBuild: true })

    const manifest = readManifest(root)
    // The adapter's launcher is the compute entrypoint; it starts the bundle under app/.
    expect(manifest.compute.web).toMatchObject({ runtime: 'NodeJs-24.x', directory: 'compute/web' })
    expect(existsSync(join(root, '.amplify/compute/web/app/config/server.js'))).toBe(true)
    expect(manifest.routes.at(-1)).toEqual({ source: '^/.*$', target: { kind: 'compute', computeName: 'web' } })
    const hashed = manifest.routes.find((route) => route.source === '^/public/assets/.*$')
    expect(hashed?.target).toEqual({ kind: 'static', cacheControl: HASHED_ASSET_CACHE_CONTROL })
    // Vite's manifest keeps its name across builds, so it is matched first and never immutable.
    const viteManifest = manifest.routes.findIndex((route) => route.source === '^/public/assets/\\.vite/manifest\\.json$')
    expect(viteManifest).toBeGreaterThanOrEqual(0)
    expect(viteManifest).toBeLessThan(manifest.routes.indexOf(hashed!))
    expect(manifest.routes[viteManifest]?.target).toEqual({ kind: 'static' })
    expect(manifest.staticAssets).toBe('static')
  })

  test('should set the marker and baked env, and resolve SSR and migrations from the bundle outside its directory', async () => {
    scaffoldApp(root)
    await buildAmplifyOutput({ rootDir: root, skipAppBuild: true })

    expect(runBundle(root)).toEqual({
      runtime: 'amplify',
      nodeEnv: 'production',
      entry: '/public/assets/app-Abc123.js',
      manifest: true,
      ssrEntryExists: true,
      ssrManifestExists: true,
      migrations: true,
    })
    expect(readFileSync(join(root, '.amplify/compute/web/app/package.json'), 'utf8')).toContain('"type": "module"')
  })

  test('should stage public/ without the dev shell and with hashed chunks under /public/assets', async () => {
    scaffoldApp(root)
    await buildAmplifyOutput({ rootDir: root, skipAppBuild: true })

    const staticDir = join(root, '.amplify/static')
    expect(existsSync(join(staticDir, 'robots.txt'))).toBe(true)
    expect(existsSync(join(staticDir, 'index.html'))).toBe(false)
    expect(existsSync(join(staticDir, 'public/assets/app-Abc123.js'))).toBe(true)
    expect(existsSync(join(staticDir, 'assets'))).toBe(false)
  })

  test('should build a CSR-only app', async () => {
    scaffoldApp(root, { ssr: false })
    await buildAmplifyOutput({ rootDir: root, skipAppBuild: true })

    expect(runBundle(root)).toMatchObject({ ssrEntryExists: null, ssrManifestExists: null })
  })

  test('should give an API-only app no static root', async () => {
    scaffoldApp(root, { ssr: false, publicDir: false })
    await buildAmplifyOutput({ rootDir: root, skipAppBuild: true })

    const manifest = readManifest(root)
    expect(manifest.staticAssets).toBe('')
    expect(manifest.routes).toEqual([{ source: '^/.*$', target: { kind: 'compute', computeName: 'web' } }])
    expect(existsSync(join(root, '.amplify/static'))).toBe(false)
  })

  test('should refuse an app on SQLite before building anything', async () => {
    scaffoldApp(root, { database: 'createSqliteDatabase' })

    await expect(buildAmplifyOutput({ rootDir: root, skipAppBuild: true })).rejects.toThrow(/SQLite/)
    expect(existsSync(join(root, '.amplify'))).toBe(false)
  })

  test('should refuse an outputDir that is the root or overlaps an input directory', async () => {
    scaffoldApp(root)

    await expect(buildAmplifyOutput({ rootDir: root, outputDir: root, skipAppBuild: true })).rejects.toThrow(/never the root itself/)
    await expect(
      buildAmplifyOutput({ rootDir: root, outputDir: join(root, 'public/out'), skipAppBuild: true }),
    ).rejects.toThrow(/apart from publicDir/)
    await expect(
      buildAmplifyOutput({ rootDir: root, outputDir: join(root, 'db'), skipAppBuild: true }),
    ).rejects.toThrow(/apart from migrationsDir/)
    expect(existsSync(join(root, 'src/amplify.ts'))).toBe(true)
  })

  test('should refuse an outputDir that reaches an input directory through a link', async () => {
    scaffoldApp(root)
    symlinkSync(join(root, 'db'), join(root, 'linked-db'))

    await expect(
      buildAmplifyOutput({ rootDir: root, outputDir: join(root, 'db'), migrationsDir: join(root, 'linked-db/migrations'), skipAppBuild: true }),
    ).rejects.toThrow(/apart from migrationsDir/)
    expect(existsSync(join(root, 'db/migrations/20260101000000_init/migration.sql'))).toBe(true)
  })

  test('should refuse an SSR chunk whose render is exported under another name', async () => {
    scaffoldApp(root)
    write(join(root, '.guren/ssr/ssr-Xyz789.js'), 'const render = () => ({ body: "", head: [] })\nexport { render as hydrate }\n')

    await expect(buildAmplifyOutput({ rootDir: root, skipAppBuild: true })).rejects.toThrow(/does not export a renderer/)
  })

  test('should keep the previous output when the build fails', async () => {
    scaffoldApp(root)
    await buildAmplifyOutput({ rootDir: root, skipAppBuild: true })
    rmSync(join(root, 'src/amplify.ts'))

    await expect(buildAmplifyOutput({ rootDir: root, skipAppBuild: true })).rejects.toThrow(/entrypoint not found/)
    expect(existsSync(join(root, '.amplify/deployment-manifest.json'))).toBe(true)
  })

  test('should replace the previous output on a second build and leave no work directory', async () => {
    scaffoldApp(root)
    await buildAmplifyOutput({ rootDir: root, skipAppBuild: true })
    write(join(root, 'public/second.txt'), 'two\n')
    await buildAmplifyOutput({ rootDir: root, skipAppBuild: true })

    expect(existsSync(join(root, '.amplify/static/second.txt'))).toBe(true)
    const buildDir = buildDirFor(join(root, '.amplify'))
    expect(readFileSync(join(buildDir, '.gitignore'), 'utf8')).toBe('*\n')
    expect(readdirSync(buildDir).sort()).toEqual(['.gitignore'])
  })

  test("should clear a dead build's leftovers and lock, and leave a live one's work directory", async () => {
    scaffoldApp(root)
    const buildDir = buildDirFor(join(root, '.amplify'))
    const dead = 2 ** 22 + 12345
    write(join(buildDir, `work-${dead}-ab12/artifact/x`), '')
    write(join(buildDir, `prev-${dead}-cd34/x`), '')
    write(join(buildDir, 'publish.lock'), `${dead}\n`)
    write(join(buildDir, `work-${process.ppid}-ef56/x`), '')

    await buildAmplifyOutput({ rootDir: root, skipAppBuild: true })

    expect(existsSync(join(buildDir, `work-${dead}-ab12`))).toBe(false)
    expect(existsSync(join(buildDir, `prev-${dead}-cd34`))).toBe(false)
    expect(existsSync(join(buildDir, 'publish.lock'))).toBe(false)
    expect(existsSync(join(buildDir, `work-${process.ppid}-ef56/x`))).toBe(true)
  })

  test('should run two builds of one app at once and publish a whole artifact', async () => {
    scaffoldApp(root)
    await Promise.all([
      buildAmplifyOutput({ rootDir: root, skipAppBuild: true }),
      buildAmplifyOutput({ rootDir: root, skipAppBuild: true }),
    ])
    expect(readManifest(root).staticAssets).toBe('static')
  })
})

describe('publishArtifact', () => {
  let root: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'guren-amplify-publish-'))
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  test('should put the previous output back when the new artifact cannot be renamed in', async () => {
    const out = join(root, '.amplify')
    write(join(out, 'deployment-manifest.json'), '{}\n')
    await prepareWorkDir(out)

    await expect(publishArtifact(out, join(root, 'missing-artifact'), 'Amplify build')).rejects.toThrow()
    expect(readFileSync(join(out, 'deployment-manifest.json'), 'utf8')).toBe('{}\n')
    expect(existsSync(join(buildDirFor(out), 'publish.lock'))).toBe(false)
  })

  test('should restore the output a killed publish left aside before publishing over it', async () => {
    const out = join(root, '.amplify')
    await prepareWorkDir(out)
    const dead = 2 ** 22 + 23456
    write(join(buildDirFor(out), `prev-${dead}-ab12/deployment-manifest.json`), '{"last":"good"}\n')

    await expect(publishArtifact(out, join(root, 'missing-artifact'), 'Amplify build')).rejects.toThrow()
    expect(readFileSync(join(out, 'deployment-manifest.json'), 'utf8')).toBe('{"last":"good"}\n')
    expect(existsSync(join(buildDirFor(out), `prev-${dead}-ab12`))).toBe(false)
  })
})

describe('buildAmplifyOutput stubs', () => {
  let root: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'guren-amplify-stubs-'))
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  test('should stub @guren/cli, which serves the Dev MCP', async () => {
    scaffoldApp(root, { ssr: false })
    write(join(root, 'src/amplify.ts'), "import * as cli from '@guren/cli'\nconsole.log(String(cli.default))\n")
    writeJson(join(root, 'node_modules/@guren/cli/package.json'), { name: '@guren/cli', type: 'module' })
    write(join(root, 'node_modules/@guren/cli/index.js'), "export default 'fake-guren-cli'\n")

    await buildAmplifyOutput({ rootDir: root, skipAppBuild: true })

    const bundle = readFileSync(join(root, '.amplify/compute/web/app/config/server.js'), 'utf8')
    expect(bundle).toContain('The Dev MCP endpoint and docs viewer (@guren/cli) are unavailable on AWS Amplify')
    expect(bundle).not.toContain('fake-guren-cli')
  })
})

describe('awsSdkDependencies', () => {
  let root: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'guren-amplify-sdk-'))
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  test('should pin each declared @aws-sdk package to the installed version', () => {
    writeJson(join(root, 'package.json'), { dependencies: { '@aws-sdk/client-s3': '^3.0.0', hono: '^4.0.0' } })
    writeJson(join(root, 'node_modules/@aws-sdk/client-s3/package.json'), { version: '3.700.1' })

    expect(awsSdkDependencies(root, 'Amplify build')).toEqual({ '@aws-sdk/client-s3': '3.700.1' })
  })

  test("should find a package a workspace hoisted to an ancestor's node_modules", () => {
    const app = join(root, 'apps/web')
    writeJson(join(app, 'package.json'), { dependencies: { '@aws-sdk/client-s3': '^3.0.0' } })
    writeJson(join(root, 'node_modules/@aws-sdk/client-s3/package.json'), { version: '3.700.2' })

    expect(awsSdkDependencies(app, 'Amplify build')).toEqual({ '@aws-sdk/client-s3': '3.700.2' })
  })

  test('should name a declared package that is not installed', () => {
    writeJson(join(root, 'package.json'), { dependencies: { '@aws-sdk/client-sqs': '^3.0.0' } })

    expect(() => awsSdkDependencies(root, 'Amplify build')).toThrow(/@aws-sdk\/client-sqs is declared/)
  })
})
