import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename, extname, resolve } from 'node:path'
import { definePlugin, type ServiceProviderConstructor } from '@guren/core'
import {
  assertOutputDirOutsideRoot,
  BUN_DEPLOY_MINIFY,
  bundledRuntimeEnv,
  DEV_ONLY_MODULES,
  DOCUMENT_ASSET_EXTENSIONS,
  DOCUMENT_ASSET_HEADERS,
  isPrecompressedSibling,
  removeShadowingIndex,
  renderDevOnlyStub,
  reportRenamedNameKeyedClasses,
  resetOutputDir,
  resolveClientAssetEnv,
  resolvePathLike,
  resolveSsrEntryFile,
  ssrRuntimePaths,
  stubbedSqlClientHints,
  unusedSqlClients,
  type DatabaseDialect,
  type PathLike,
  type UnusedSqlClient,
} from '@guren/core/internal/deploy-build'
import { reportDeployRuntimeHazards } from '@guren/core/internal/deploy-check'

/** Prefixes every diagnostic this build emits. */
const LABEL = 'Vercel build'

export interface VercelAppLike {
  boot(): Promise<void>
  fetch(request: Request): Response | Promise<Response>
}

export interface VercelHandler {
  fetch(request: Request): Response | Promise<Response>
}

export interface BuildVercelOutputOptions {
  rootDir?: PathLike
  entrypoint?: PathLike
  outputDir?: PathLike
  publicDir?: PathLike
  docsDir?: PathLike
  ssrDir?: PathLike
  migrationsDir?: PathLike
  /**
   * Databases this app connects to, overriding what is read from
   * `config/database.ts`. Every other dialect's client is stubbed out of the
   * bundle. Pass this when the config reaches a factory without naming it and
   * the build reports that it could not tell.
   */
  databaseDialects?: readonly DatabaseDialect[]
}

/**
 * Configuration for the Vercel plugin. Currently empty — reserved so future
 * fields never force another registration-shape change.
 */
export interface VercelPluginConfig {}

const factory = definePlugin<VercelPluginConfig>({
  name: 'vercel',
  register() {},
})

/** Register the Vercel plugin. */
export function vercelPlugin(config: VercelPluginConfig = {}): ServiceProviderConstructor {
  return factory(config)
}

export async function createVercelHandler(app: VercelAppLike): Promise<VercelHandler> {
  await app.boot()
  return {
    fetch(request: Request) {
      return app.fetch(request)
    },
  }
}

export async function buildVercelOutput(options: BuildVercelOutputOptions = {}): Promise<void> {
  const root = resolvePathLike(options.rootDir ?? new URL('..', import.meta.url))
  const out = resolvePathLike(options.outputDir ?? resolve(root, '.vercel/output'))
  const funcDir = resolve(out, 'functions/index.func')
  const entrypoint = resolvePathLike(options.entrypoint ?? resolve(root, 'src/vercel.ts'))
  const handler = `${basename(entrypoint, extname(entrypoint))}.js`
  const publicDir = resolvePathLike(options.publicDir ?? resolve(root, 'public'))
  const docsDir = resolvePathLike(options.docsDir ?? resolveNearestDocsDir(root) ?? resolve(root, 'docs'))
  const ssrDir = resolvePathLike(options.ssrDir ?? resolve(root, '.guren/ssr'))
  const migrationsDir = resolvePathLike(options.migrationsDir ?? resolve(root, 'db/migrations'))

  // Validated up front so a bad option fails before anything else, but the
  // delete waits until the environment resolves — a stale or partial SSR build
  // must not take the previous deploy output with it.
  assertOutputDirOutsideRoot(out, root, LABEL)

  // Checked here rather than left to the bundler, which only fails after the
  // previous output is gone.
  if (!existsSync(entrypoint)) {
    throw new Error(
      `${LABEL}: entrypoint not found at ${entrypoint}. Run \`bunx guren plugin @guren/plugin-vercel\` to scaffold src/vercel.ts, or pass "entrypoint".`,
    )
  }

  // Before anything is written, so an in-memory store default on Vercel is
  // reported where the developer is still reading (RFC 0020 Part 0).
  await reportDeployRuntimeHazards({ root, label: LABEL })

  const env = buildVercelEnvironment(publicDir, ssrDir)

  resetOutputDir(out, root, LABEL)

  mkdirSync(funcDir, { recursive: true })
  mkdirSync(resolve(out, 'static'), { recursive: true })

  writeFileSync(
    resolve(out, 'config.json'),
    JSON.stringify(
      {
        version: 3,
        routes: [
          // Built assets self-reference the Vite plugin's derived base,
          // `/public/assets/`, while the files are copied to the output root;
          // without this every chunk the entry imports falls through to the
          // function and comes back as HTML. A `rewrites` entry in vercel.json
          // only covers builds Vercel runs; a `--prebuilt` upload is routed here alone.
          { src: '/public/(.*)', dest: '/$1' },
          { handle: 'filesystem' },
          { src: '/(.*)', dest: '/index' },
          // Runs only once a build match was found, and matches the *resolved*
          // destination rather than the requested path (vercel's dev router
          // passes routeResult.dest): a CDN-answered request keeps its own path
          // and matches, one that fell through arrives as "/index" and cannot.
          // In the initial phase a dynamic /sitemap.xml would be a download.
          { handle: 'hit' },
          {
            src: documentAssetPattern(),
            headers: { ...DOCUMENT_ASSET_HEADERS },
            // Required of every route after `handle: 'hit'`, which also
            // forbids `dest` and `status`. A header the function already set is
            // left alone here, so a route serving its own Content-Disposition
            // keeps it.
            continue: true,
          },
        ],
      },
      null,
      2,
    ),
  )

  writeFileSync(
    resolve(funcDir, '.vc-config.json'),
    JSON.stringify(
      {
        handler,
        runtime: 'bun1.x',
        launcherType: 'Nodejs',
        shouldAddHelpers: true,
        environment: env,
      },
      null,
      2,
    ),
  )

  await bundleFunction({
    entrypoint,
    funcDir,
    root,
    dialects: options.databaseDialects,
    // Inlined into the bundle rather than added to the function environment:
    // Vercel caps environment configuration size, which a real app's manifest
    // can exceed, and the bundle has no such limit.
    bundledEnv: bundledRuntimeEnv(root, publicDir, LABEL),
  })

  if (existsSync(ssrDir)) {
    cpSync(ssrDir, resolve(funcDir, '.guren/ssr'), { recursive: true })
  }

  if (existsSync(migrationsDir)) {
    cpSync(migrationsDir, resolve(funcDir, 'db/migrations'), { recursive: true })
  }

  if (existsSync(docsDir)) {
    cpSync(docsDir, resolve(funcDir, 'docs'), { recursive: true })
  }

  if (existsSync(publicDir)) {
    // No `/public/assets` mirror here, unlike `stageStaticAssets`: the
    // generated `config.json` rewrites `/public/(.*)` onto the output root
    // instead. The dev shell still has to go — the CDN answers for `static/`
    // ahead of the function, so `index.html` would shadow the app's root route.
    const clientAssetsDir = resolve(publicDir, 'assets')
    cpSync(publicDir, resolve(out, 'static'), {
      recursive: true,
      filter: (source) => !isPrecompressedSibling(clientAssetsDir, source),
    })
    removeShadowingIndex(resolve(out, 'static'))
  }
}

/**
 * Matches a staged path whose extension a browser would render as a document;
 * the CDN serves `.vercel/output/static` ahead of the function, so the
 * framework's own guard never sees these files. A character class per letter
 * because Vercel compiles `src` case-sensitively (a plain extension leaves
 * logo.SVG inline) and validates it as a JavaScript `RegExp`, so no inline flag.
 */
function documentAssetPattern(): string {
  const alternatives = DOCUMENT_ASSET_EXTENSIONS.map((extension) =>
    [...extension].map((character) => `[${character}${character.toUpperCase()}]`).join(''),
  ).join('|')

  return `^/.*\\.(?:${alternatives})$`
}

/**
 * Why each dev-only module cannot run here, or `null` for one that can. `sqlite`
 * is the `null`: the function runs on Vercel's Bun runtime, so `bun:sqlite` works
 * and stubbing it would break an app shipping a read-only sqlite file beside its
 * function. Keyed on every kind `DEV_ONLY_MODULES` contains, so a kind added
 * there is a compile error here.
 */
const UNAVAILABLE_ON_VERCEL: Record<(typeof DEV_ONLY_MODULES)[number]['kind'], string | null> = {
  sqlite: null,
  vite: 'The Vite dev server is unavailable on Vercel — assets are served from the static output directory.',
  mcp:
    'The Dev MCP endpoint and docs viewer (@guren/cli) are unavailable on Vercel — they read and generate files on disk, and the function filesystem is read-only.',
}

/**
 * Modules replaced with throwing stubs, in match order. One defect shape — a
 * *literal* dynamic import of a package the app never installed, followed by a
 * bundler regardless of branch: dev-only modules, and SQL clients of unused
 * dialects.
 */
function stubbedModules(unusedClients: readonly UnusedSqlClient[]): Record<string, string> {
  const devOnly = DEV_ONLY_MODULES.flatMap((module) => {
    const message = UNAVAILABLE_ON_VERCEL[module.kind]
    return message === null ? [] : [[module.specifier, renderDevOnlyStub(module, message)]]
  })

  const unused = unusedClients.map(({ module, message }) => [module.specifier, renderDevOnlyStub(module, message)])

  return Object.fromEntries([...devOnly, ...unused])
}

const STUB_NAMESPACE = 'guren-vercel-stub'

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// Derived from the stubs actually rendered, so it stays the only enumeration of
// stubbed specifiers.
function stubFilter(stubs: Record<string, string>): RegExp {
  return new RegExp(`^(?:${Object.keys(stubs).map(escapeRegExp).join('|')})$`)
}

/**
 * Bundle the function with Bun's JS API rather than by spawning `bun build`.
 *
 * The CLI has no way to replace a module — no alias flag, no plugin flag — and
 * this build needs one, which is why this platform had no stub mechanism at
 * all while the other two did. The API takes plugins.
 */
async function bundleFunction(input: {
  entrypoint: string
  funcDir: string
  root: string
  dialects: readonly DatabaseDialect[] | undefined
  bundledEnv: Record<string, string>
}): Promise<void> {
  const unused = unusedSqlClients({ root: input.root, label: LABEL, dialects: input.dialects })
  const stubs = stubbedModules(unused)
  const filter = stubFilter(stubs)

  const result = await Bun.build({
    entrypoints: [input.entrypoint],
    // `Bun.build` rejects with a bare "Bundle failed" AggregateError by default
    // (Bun >= 1.2), discarding the module it could not resolve — opting out is
    // what makes the `result.logs` report below reachable.
    throw: false,
    outdir: input.funcDir,
    target: 'bun',
    minify: BUN_DEPLOY_MINIFY,
    metafile: true,
    define: {
      // `bun build` inlines `process.env.NODE_ENV` at bundle time (defaulting
      // to "development"), so pin it to "production" for the deployed function.
      'process.env.NODE_ENV': '"production"',
      // Substituting each read means the function needs neither the files nor
      // environment configuration. A `define` matches one exact expression, so
      // @guren/server pins each read's form (tests/env-gate-form.test.ts).
      ...Object.fromEntries(
        Object.entries(input.bundledEnv).map(([key, value]) => [`process.env.${key}`, JSON.stringify(value)]),
      ),
    },
    plugins: [
      {
        name: 'guren-vercel-stubs',
        setup(build) {
          build.onResolve({ filter }, (args) => ({ path: args.path, namespace: STUB_NAMESPACE }))
          build.onLoad({ filter: /.*/, namespace: STUB_NAMESPACE }, (args) => ({
            contents: stubs[args.path],
            loader: 'js',
          }))
        },
      },
    ],
  })

  if (!result.success) {
    const logs = result.logs.map((log) => String(log))
    const hints = stubbedSqlClientHints({ logs, namespace: STUB_NAMESPACE, unused, label: LABEL })
    throw new Error(`${LABEL}: bun build failed.\n${[...logs, ...hints].join('\n')}`)
  }

  await reportRenamedNameKeyedClasses(result, { root: input.root, label: LABEL })
}

function buildVercelEnvironment(publicDir: string, ssrDir: string): Record<string, string> {
  const env: Record<string, string> = {
    NODE_ENV: 'production',
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: '/tmp/.bun-cache',
    BUN_INSTALL_CACHE_DIR: '/tmp/.bun-install-cache',
    TMPDIR: '/tmp',
  }

  const assetEnv = resolveClientAssetEnv(publicDir, 'resources/js/app.tsx', LABEL)
  if (assetEnv.entry) {
    env.GUREN_INERTIA_ENTRY = assetEnv.entry
  }
  if (assetEnv.styles) {
    env.GUREN_INERTIA_STYLES = assetEnv.styles
  }

  const ssrFile = resolveSsrEntryFile(ssrDir, 'resources/js/ssr.tsx', LABEL)
  if (ssrFile) {
    // Relative specifiers resolve from the function root, where the SSR bundle
    // is copied.
    const ssrPaths = ssrRuntimePaths(ssrDir, ssrFile, './.guren/ssr')
    env.GUREN_INERTIA_SSR_ENTRY = ssrPaths.entry
    if (ssrPaths.manifest) {
      env.GUREN_INERTIA_SSR_MANIFEST = ssrPaths.manifest
    }
  }

  env.GUREN_INERTIA_IMPORT_MAP = JSON.stringify({
    '@guren/inertia-client': '/vendor/inertia-client.tsx',
  })

  return env
}

function resolveNearestDocsDir(startDir: string, maxDepth = 6): string | undefined {
  let currentDir = startDir

  for (let depth = 0; depth < maxDepth; depth += 1) {
    const candidate = resolve(currentDir, 'docs')
    if (existsSync(candidate)) {
      return candidate
    }

    const parent = resolve(currentDir, '..')
    if (parent === currentDir) {
      break
    }
    currentDir = parent
  }

  return undefined
}

