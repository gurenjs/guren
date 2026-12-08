/**
 * The walk of a screens-first plan in the Dev Center (RFC 0040 §5): `/_guren/walk/<slug>` frames the
 * prototype this checkout builds under `.guren/dev-center/walk/<slug>/`, served beside the page at
 * `site/`, so the page can read which Inertia component is open and save a comment against its view.
 */

import { existsSync } from 'node:fs'
import { lstat, mkdir, readFile, realpath, rename, rm, stat } from 'node:fs/promises'
import { extname, join, sep } from 'node:path'

import { findAppPackageBin } from './app-package-bin'
import { cliEntry } from './cli-entry'
import { DEV_CENTER_DIR, stateDir } from './dev-center-dir'
import { walkSitePath, type WalkRoute } from './dev-center-links'
import { locatePlan, NO_STORE, problem } from './dev-center-review'
import { planHashOrNull } from './plan/identity'
import { savedFeedbackFile } from './plan/saved-feedback'
import { PROTOTYPE_FIXTURE_FILE } from './prototype-check'
import { bunExecutable, runCaptured, type CapturedExec } from './subprocess'

export const WALK_VERSION = 1

export interface WalkView {
  id: string
  /** The page component, which Inertia reports as the open page's `component`. */
  page: string
  purpose: string
}

export type WalkBuild =
  | { state: 'none' }
  | { state: 'building'; since: string }
  | { state: 'built'; builtAt: string }
  | { state: 'failed'; at: string; output: string }

export interface WalkReport {
  schemaVersion: typeof WALK_VERSION
  file: string
  title: string
  /** What the saved review is stamped with: a POST to the feedback route names it. */
  planDigest: string
  planHash: string | null
  /** Why the plan has no walk: not screens first, or no prototype fixture to build with. */
  refusal?: string
  views: WalkView[]
  /** The plan's GET routes with no parameter, where a walk can start: the app's own root may have no fixture entry. */
  starts: string[]
  build: WalkBuild
  /** The build's base, which the frame opens. */
  site: string
  feedbackFile: string
}

/** The directory a walk is built into, app-relative: `stateDir()` makes `.guren/dev-center/` ignore itself. */
export function walkBuildDir(slug: string): string {
  return `${DEV_CENTER_DIR}/walk/${slug}`
}

// The output kept of a failed build: its tail, where Vite and the typecheck say what failed.
const OUTPUT_TAIL = 4_000
const CODEGEN_TIMEOUT_MS = 120_000
const BUILD_TIMEOUT_MS = 300_000
// A dev server's own mode and its Vite address would turn the build into a development one.
const BUILD_UNSET = ['NODE_ENV', 'VITE_DEV_SERVER_URL']

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
}

interface WalkState {
  running?: { since: string; done: Promise<void> }
  failed?: { at: string; output: string }
}

export interface WalkOptions {
  /** Runs codegen and the build, for tests. */
  exec?: CapturedExec
}

/** What the page shows before and after a build; the plan's views come from the plan, never from the build. */
async function walkReport(cwd: string, slug: string, state: WalkState): Promise<WalkReport> {
  const located = await locatePlan(cwd, slug)
  const plan = located.plan
  const refusal = plan.screens !== 'first'
    ? 'This plan does not order screens first, so it has no prototype to walk.'
    : !existsSync(join(cwd, PROTOTYPE_FIXTURE_FILE)) ? `There is no prototype fixture (${PROTOTYPE_FIXTURE_FILE}) to build with: run bunx guren add prototype.` : undefined
  return {
    schemaVersion: WALK_VERSION,
    file: located.file,
    title: plan.title,
    planDigest: located.digest,
    planHash: planHashOrNull(plan),
    ...(refusal ? { refusal } : {}),
    views: plan.views.filter((view) => view.change.kind !== 'drop').map((view) => ({ id: view.id, page: view.page, purpose: view.purpose })),
    starts: [...new Set(plan.routes.filter((route) => route.method === 'GET' && route.change.kind !== 'drop' && !route.path.includes(':')).map((route) => route.path))],
    build: await buildState(cwd, slug, state),
    site: walkSitePath(slug),
    feedbackFile: savedFeedbackFile(slug),
  }
}

async function buildState(cwd: string, slug: string, state: WalkState): Promise<WalkBuild> {
  if (state.running) return { state: 'building', since: state.running.since }
  const root = await servedRoot(cwd, slug)
  const index = root === undefined ? undefined : await stat(join(root, 'index.html')).catch(() => undefined)
  const builtAt = index?.isFile() ? index.mtime.toISOString() : undefined
  if (state.failed && (builtAt === undefined || state.failed.at > builtAt)) return { state: 'failed', ...state.failed }
  return builtAt === undefined ? { state: 'none' } : { state: 'built', builtAt }
}

function tail(text: string): string {
  return text.length > OUTPUT_TAIL ? `…${text.slice(-OUTPUT_TAIL)}` : text
}

/** `.guren/dev-center/walk/<slug>/`, refused where a link stands in for a directory, as `stateDir()` refuses one above it. */
async function buildDirectory(cwd: string, slug: string): Promise<string> {
  const dir = await stateDir(cwd)
  for (const path of [join(dir, 'walk'), join(dir, 'walk', slug)]) {
    const info = await lstat(path).catch(() => undefined)
    if (info?.isSymbolicLink()) throw new Error(`${path} is a symbolic link; a walk is built only into a directory of the checkout`)
  }
  await mkdir(join(dir, 'walk'), { recursive: true })
  return join(dir, 'walk', slug)
}

/** The build's directory as served: only where it is that very directory of the checkout, no link on the way. */
async function servedRoot(cwd: string, slug: string): Promise<string | undefined> {
  const [realCwd, realRoot] = await Promise.all([realpath(cwd), realpath(join(cwd, walkBuildDir(slug)))].map((read) => read.catch(() => undefined)))
  return realCwd !== undefined && realRoot === join(realCwd, walkBuildDir(slug)) ? realRoot : undefined
}

async function runBuild(cwd: string, slug: string, exec: CapturedExec): Promise<WalkBuild> {
  const fail = (output: string): WalkBuild => ({ state: 'failed', at: new Date().toISOString(), output: tail(output.trim()) })
  let target: string
  try {
    target = await buildDirectory(cwd, slug)
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error))
  }
  // Built beside the walk and moved over it once it succeeds: a failed or concurrent build never leaves a half-written one.
  // A dot cannot open a slug, so no plan's walk is named so.
  const staging = join(target, '..', `.${slug}-${process.pid}-${Date.now()}`)
  try {
    return await buildInto(cwd, slug, exec, staging, target, fail)
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined)
  }
}

async function buildInto(cwd: string, slug: string, exec: CapturedExec, staging: string, target: string, fail: (output: string) => WalkBuild): Promise<WalkBuild> {
  const vite = await findAppPackageBin(cwd, 'vite', 'vite')
  if ('missing' in vite) return fail(`${vite.missing}, so the prototype cannot be built.`)
  const options = { processGroup: true, unset: BUILD_UNSET }
  // The pages and routes the fixture imports are generated: a checkout whose dev server is not running has them stale.
  const codegen = await exec([bunExecutable(), cliEntry(), 'codegen'], cwd, { ...options, timeoutMs: CODEGEN_TIMEOUT_MS })
  if (codegen.timedOut || codegen.exitCode !== 0) return fail(`guren codegen ${codegen.timedOut ? 'timed out' : `exited with ${codegen.exitCode}`}:\n${codegen.stdout}${codegen.stderr}`)
  const build = await exec(
    // Absolute, since Vite resolves a relative outDir against a `root` the app's config may move. Nothing is emptied:
    // an app's `rollupOptions.output.dir` wins over `--outDir`, and Vite would empty that directory instead.
    [bunExecutable(), vite.bin, 'build', '--mode', 'prototype', '--base', walkSitePath(slug), '--outDir', staging, '--no-emptyOutDir'],
    cwd,
    { ...options, timeoutMs: BUILD_TIMEOUT_MS },
  )
  if (build.timedOut) return fail(`The build did not finish within ${BUILD_TIMEOUT_MS / 1000} s:\n${build.stdout}${build.stderr}`)
  if (build.exitCode !== 0) return fail(`vite build exited with ${build.exitCode}:\n${build.stdout}${build.stderr}`)
  const built = await stat(join(staging, 'index.html')).catch(() => undefined)
  if (!built?.isFile()) {
    return fail(`vite build wrote no index.html into ${walkBuildDir(slug)}: does the client entry pass \`prototype\` to startInertiaClient(), and does the Vite config leave rollupOptions.output.dir unset?\n${build.stdout}${build.stderr}`)
  }
  await rm(target, { recursive: true, force: true })
  await rename(staging, target)
  const index = await stat(join(target, 'index.html'))
  return { state: 'built', builtAt: index.mtime.toISOString() }
}

/** The file below the build a site path names, or `undefined` for a path that leaves it or names no file. */
async function siteFile(cwd: string, slug: string, encoded: string, navigation: boolean): Promise<string | undefined> {
  let segments: string[]
  try {
    segments = encoded === '' ? [] : encoded.split('/').map((segment) => decodeURIComponent(segment))
  } catch {
    return undefined
  }
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..' || /[/\\\0]/u.test(segment))) return undefined
  const root = await servedRoot(cwd, slug)
  if (root === undefined) return undefined
  const candidate = join(root, ...segments)
  const info = await lstat(candidate).catch(() => undefined)
  // The prototype client routes in the browser: a document the build has no file for, or a path with no extension, is one of its pages.
  const path = info?.isFile() ? candidate : navigation || extname(segments.at(-1) ?? '') === '' ? join(root, 'index.html') : undefined
  if (path === undefined) return undefined
  const real = await realpath(path).catch(() => undefined)
  return real !== undefined && real.startsWith(`${root}${sep}`) ? real : undefined
}

async function serveSite(cwd: string, slug: string, encoded: string, request: Request): Promise<Response> {
  const dest = request.headers.get('sec-fetch-dest')
  const navigation = dest === 'document' || dest === 'iframe'
  const file = await siteFile(cwd, slug, encoded, navigation)
  if (file === undefined) return new Response('Not found', { status: 404, headers: NO_STORE })
  return new Response(await readFile(file), {
    headers: {
      ...NO_STORE,
      'Content-Type': CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
      // The walk page frames it from the same origin; nothing else may.
      'Content-Security-Policy': "frame-ancestors 'self'",
    },
  })
}

/** The walk's JSON, its build and its static files; the page itself is the Dev Center shell. */
export function createWalkHandler(cwd: string, options: WalkOptions = {}): (request: Request, route: WalkRoute) => Promise<Response> {
  const exec = options.exec ?? runCaptured
  const states = new Map<string, WalkState>()
  const stateOf = (slug: string): WalkState => {
    let state = states.get(slug)
    if (!state) states.set(slug, state = {})
    return state
  }
  return async (request, route) => {
    const allowed = route.resource === 'build' ? 'POST' : 'GET'
    if (request.method !== allowed && !(allowed === 'GET' && request.method === 'HEAD')) {
      return new Response('Method not allowed', { status: 405, headers: { ...NO_STORE, Allow: allowed } })
    }
    try {
      if (route.resource === 'site') return await serveSite(cwd, route.slug, route.file ?? '', request)
      const state = stateOf(route.slug)
      if (route.resource === 'json') return Response.json(await walkReport(cwd, route.slug, state), { headers: NO_STORE })
      // Building runs the application's Vite config, so another site must not start one.
      if (request.headers.get('origin') !== new URL(request.url).origin) return problem(403, 'origin', 'A walk is built from the Dev Center page only.')
      const report = await walkReport(cwd, route.slug, state)
      if (report.refusal) return problem(409, 'no-walk', report.refusal)
      // Answered at once and read back from walk.json: a dev server closes a request idle past its 10 s.
      // One build per plan at a time: a second click joins the first.
      if (!state.running) {
        const since = new Date().toISOString()
        const done = runBuild(cwd, route.slug, exec).then((build) => {
          state.failed = build.state === 'failed' ? { at: build.at, output: build.output } : undefined
        }, (error: unknown) => {
          state.failed = { at: new Date().toISOString(), output: error instanceof Error ? error.message : String(error) }
        }).finally(() => { state.running = undefined })
        state.running = { since, done }
      }
      return Response.json({ ...report, build: { state: 'building', since: state.running.since } }, { status: 202, headers: NO_STORE })
    } catch (error) {
      if (error instanceof Response) return error
      return problem(503, 'read-failed', 'The plan could not be read.')
    }
  }
}
