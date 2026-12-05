import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { contributeServer } from '@aws-amplifygen3/adapter-nodejs'
import { validateHostingManifest } from '@aws-amplifygen3/deployment-manifest'
import { assertValidRegex } from '@aws-amplifygen3/deployment-manifest/regex'
import {
  assertOutputDirOutsideRoot,
  BUN_DEPLOY_MINIFY,
  bundledRuntimeEnv,
  detectDatabaseDialects,
  DEV_ONLY_MODULES,
  importSpecifier,
  renderDevOnlyStub,
  reportRenamedNameKeyedClasses,
  resolveClientAssetEnv,
  resolvePathLike,
  resolveSsrEntryFile,
  ssrRuntimePaths,
  stageStaticAssets,
  stubbedSqlClientHints,
  unusedSqlClients,
  type ClientAssetEnv,
  type DatabaseDialect,
  type PathLike,
  type UnusedSqlClient,
} from '@guren/core/internal/deploy-build'
import { reportDeployRuntimeHazards } from '@guren/core/internal/deploy-check'
import { AWS_SDK_EXTERNAL, awsSdkDependencies, installAwsSdk } from './aws-sdk'
import { buildRoutes, composeManifest, COMPUTE_NAME, STATIC_ASSETS_DIR } from './manifest'
import { prepareWorkDir, publishArtifact } from './publish'
import { renderServerEntry, SERVER_ENTRYPOINT, SSR_STAGED_PREFIX } from './wrapper'

const LABEL = 'Amplify build'

export interface BuildAmplifyOutputOptions {
  /** Default: `process.cwd()`. */
  rootDir?: PathLike
  /** Default: `<root>/.amplify`. */
  outputDir?: PathLike
  /** Default: `<root>/src/amplify.ts`. */
  entrypoint?: PathLike
  /** Default: `<root>/public`. */
  publicDir?: PathLike
  /** Default: `<root>/.guren/ssr`. */
  ssrDir?: PathLike
  /** Default: `<root>/db/migrations`. */
  migrationsDir?: PathLike
  /** Default: `'resources/js/app.tsx'`. */
  clientEntryKey?: string
  /** Default: `'resources/js/ssr.tsx'`. */
  ssrEntryKey?: string
  skipAppBuild?: boolean
  /** Default: detected from `config/database.ts`, as `unusedSqlClients()` does. */
  databaseDialects?: readonly DatabaseDialect[]
}

const UNAVAILABLE_ON_AMPLIFY: Record<(typeof DEV_ONLY_MODULES)[number]['kind'], string> = {
  sqlite: 'bun:sqlite is unavailable on AWS Amplify, which runs Node.js 24. Use createPostgresDatabase() or createMysqlDatabase().',
  vite: 'The Vite dev server is unavailable on AWS Amplify; built assets are served from the static root.',
  mcp: 'The Dev MCP endpoint and docs viewer (@guren/cli) are unavailable on AWS Amplify; they read and generate files on disk.',
}

const STUB_NAMESPACE = 'guren-amplify-stub'

/**
 * Assemble an AWS Amplify deployment artifact (`.amplify/`) from a Guren app:
 * a Node.js 24 compute bundle with its SSR chunks, migrations and AWS SDK
 * packages, the static files, and a validated `deployment-manifest.json`.
 */
export async function buildAmplifyOutput(options: BuildAmplifyOutputOptions = {}): Promise<void> {
  const root = resolvePathLike(options.rootDir ?? process.cwd())
  const out = resolvePathLike(options.outputDir ?? resolve(root, '.amplify'))
  const entrypoint = resolvePathLike(options.entrypoint ?? resolve(root, 'src/amplify.ts'))
  const publicDir = resolvePathLike(options.publicDir ?? resolve(root, 'public'))
  const ssrDir = resolvePathLike(options.ssrDir ?? resolve(root, '.guren/ssr'))
  const migrationsDir = resolvePathLike(options.migrationsDir ?? resolve(root, 'db/migrations'))

  assertOutputDirOutsideRoot(out, root, LABEL)
  assertOutputDirApart(out, { publicDir, ssrDir, migrationsDir })
  const dialects = refuseSqlite(root, options.databaseDialects)

  await reportDeployRuntimeHazards({ root, label: LABEL })

  if (!options.skipAppBuild) {
    runAppBuild(root)
  }

  if (!existsSync(entrypoint)) {
    throw new Error(
      `${LABEL}: entrypoint not found at ${entrypoint}. Create src/amplify.ts calling serveAmplify(app) from @guren/plugin-amplify/server, or pass "entrypoint".`,
    )
  }

  const ssrFile = resolveSsrEntry(ssrDir, options.ssrEntryKey ?? 'resources/js/ssr.tsx')
  // An API-only app has no public/, and no client entry to warn about.
  const assetEnv: ClientAssetEnv = existsSync(publicDir)
    ? resolveClientAssetEnv(publicDir, options.clientEntryKey ?? 'resources/js/app.tsx', LABEL)
    : {}
  const sdk = awsSdkDependencies(root, LABEL)

  let work: string | undefined
  let staging: string | undefined
  try {
    work = await prepareWorkDir(out)
    staging = mkdtempSync(join(realpathSync(tmpdir()), 'guren-amplify-compute-'))
    const env: Record<string, string> = { ...bundledRuntimeEnv(root, publicDir, LABEL) }
    if (assetEnv.entry) env.GUREN_INERTIA_ENTRY = assetEnv.entry
    if (assetEnv.styles) env.GUREN_INERTIA_STYLES = assetEnv.styles

    const entryDir = join(work, 'entry')
    mkdirSync(entryDir, { recursive: true })
    const entryFile = join(entryDir, 'server-entry.ts')
    writeFileSync(entryFile, renderServerEntry({
      appEntrySpecifier: importSpecifier(entryDir, entrypoint, LABEL),
      env,
      ssr: ssrFile ? ssrRuntimePaths(ssrDir, ssrFile, SSR_STAGED_PREFIX) : undefined,
    }))

    const unused = unusedSqlClients({ root, label: LABEL, dialects })
    await bundleServer(entryFile, join(staging, 'config'), unused, root)

    writeFileSync(join(staging, 'package.json'), `${JSON.stringify({ type: 'module', dependencies: sdk }, null, 2)}\n`)
    if (existsSync(migrationsDir)) {
      // A link would point back into the checkout, outside what the adapter copies.
      cpSync(migrationsDir, join(staging, 'db/migrations'), { recursive: true, dereference: true })
    }
    if (ssrFile) {
      cpSync(ssrDir, join(staging, '.guren/ssr'), { recursive: true, dereference: true })
    }
    installAwsSdk(staging, sdk, LABEL)

    const artifact = join(work, 'artifact')
    const staticDir = join(artifact, STATIC_ASSETS_DIR)
    stageStaticAssets(publicDir, staticDir)
    const hasStaticFiles = readdirSync(staticDir).length > 0
    if (!hasStaticFiles) {
      rmSync(staticDir, { recursive: true })
    }

    // Tracing would drop the SSR chunks and migrations, read through computed
    // paths, without a warning; the staging directory is exactly what runs.
    const contribution = await contributeServer({
      projectRoot: staging,
      outputDir: artifact,
      servers: { [COMPUTE_NAME]: { entrypoint: SERVER_ENTRYPOINT } },
      trace: false,
    })

    const routes = buildRoutes(staticDir, COMPUTE_NAME)
    for (const route of routes) {
      assertValidRegex(route.source)
    }
    const manifest = validateHostingManifest(composeManifest(routes, contribution.compute, hasStaticFiles))
    writeFileSync(join(artifact, 'deployment-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)

    await publishArtifact(out, artifact, LABEL)
  } finally {
    for (const dir of [staging, work]) {
      if (dir) rmSync(dir, { recursive: true, force: true })
    }
  }
}

function contains(dir: string, path: string): boolean {
  const rel = relative(dir, path)
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`))
}

// The real path of `path`, or of its nearest existing ancestor with the rest appended.
function realPath(path: string): string {
  if (existsSync(path)) {
    return realpathSync(path)
  }
  const parent = dirname(path)
  return parent === path ? path : join(realPath(parent), basename(path))
}

// Compared by real path: an input reached through a link is still the directory a publish replaces.
function assertOutputDirApart(out: string, inputs: Record<string, string>): void {
  const realOut = realPath(out)
  for (const [name, dir] of Object.entries(inputs)) {
    const realDir = realPath(dir)
    if (contains(realDir, realOut) || contains(realOut, realDir)) {
      throw new Error(`${LABEL}: outputDir (${out}) must be apart from ${name} (${dir}); it is replaced on every build.`)
    }
  }
}

function refuseSqlite(root: string, explicit: readonly DatabaseDialect[] | undefined): readonly DatabaseDialect[] | undefined {
  const dialects = explicit ?? detectDatabaseDialects(root).dialects
  if (dialects?.includes('sqlite')) {
    throw new Error(
      `${LABEL}: this app uses SQLite, whose driver needs bun:sqlite. Amplify runs Node.js 24; move to createPostgresDatabase() or createMysqlDatabase() first.`,
    )
  }
  return explicit
}

function stubsFor(unused: readonly UnusedSqlClient[]): Record<string, string> {
  return {
    ...Object.fromEntries(
      DEV_ONLY_MODULES.map((module) => [module.specifier, renderDevOnlyStub(module, UNAVAILABLE_ON_AMPLIFY[module.kind])]),
    ),
    ...Object.fromEntries(unused.map(({ module, message }) => [module.specifier, renderDevOnlyStub(module, message)])),
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

async function bundleServer(entry: string, outdir: string, unused: readonly UnusedSqlClient[], root: string): Promise<void> {
  const stubs = stubsFor(unused)
  const filter = new RegExp(`^(?:${Object.keys(stubs).map(escapeRegExp).join('|')})$`)

  const result = await Bun.build({
    entrypoints: [entry],
    // Rejects with a bare "Bundle failed" otherwise, losing the module it could not resolve.
    throw: false,
    outdir,
    naming: 'server.js',
    target: 'node',
    format: 'esm',
    minify: BUN_DEPLOY_MINIFY,
    metafile: true,
    define: { 'process.env.NODE_ENV': '"production"' },
    external: [AWS_SDK_EXTERNAL],
    plugins: [
      {
        name: 'guren-amplify-stubs',
        setup(build) {
          build.onResolve({ filter }, (args) => ({ path: args.path, namespace: STUB_NAMESPACE }))
          build.onLoad({ filter: /.*/, namespace: STUB_NAMESPACE }, (args) => ({ contents: stubs[args.path], loader: 'js' }))
        },
      },
    ],
  })

  if (!result.success) {
    const logs = result.logs.map((log) => String(log))
    const hints = stubbedSqlClientHints({ logs, namespace: STUB_NAMESPACE, unused, label: LABEL, flag: '--database' })
    throw new Error(`${LABEL}: bun build failed.\n${[...logs, ...hints].join('\n')}`)
  }

  await reportRenamedNameKeyedClasses(result, { root, label: LABEL })
}

function hasBuildScript(root: string): boolean {
  const path = resolve(root, 'package.json')
  if (!existsSync(path)) {
    return false
  }
  try {
    const { scripts } = JSON.parse(readFileSync(path, 'utf8')) as { scripts?: Record<string, string> }
    return Boolean(scripts?.build)
  } catch {
    return false
  }
}

function runAppBuild(root: string): void {
  if (!hasBuildScript(root)) {
    console.warn(`${LABEL}: no "build" script in package.json; skipping the app build step.`)
    return
  }

  const result = Bun.spawnSync({ cmd: ['bun', 'run', 'build'], cwd: root, stdout: 'inherit', stderr: 'inherit' })
  if (result.exitCode !== 0) {
    throw new Error(`${LABEL}: the app "build" script failed.`)
  }
}

// Checked statically: importing the chunk would run the app's module-scope side
// effects inside the build, and a missing renderer otherwise falls back to CSR silently.
function resolveSsrEntry(ssrDir: string, ssrEntryKey: string): string | undefined {
  const file = resolveSsrEntryFile(ssrDir, ssrEntryKey, LABEL)
  if (file && !hasRendererExport(readFileSync(file, 'utf8'))) {
    throw new Error(`${LABEL}: SSR entry ${file} does not export a renderer (expected a named "render" or default export).`)
  }
  return file
}

function hasRendererExport(source: string): boolean {
  return (
    /export\s*\*\s*from/.test(source)
    || /export\s+default\b/.test(source)
    // `render` exported under its own name or as `default`, or anything exported as either.
    || /export\s*\{[^}]*\b(?:render|default)\b(?!\s+as\b)[^}]*\}/.test(source)
    || /export\s*\{[^}]*\bas\s+(?:render|default)\b[^}]*\}/.test(source)
    || /export\s+(?:const|let|var|function|async\s+function)\s+render\b/.test(source)
  )
}
