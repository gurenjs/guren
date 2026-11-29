/**
 * `guren dev-center` (RFC 0040 §12, "Starting it"): the Dev Center served by itself on a loopback port the system
 * picks, with no database and no boot, so a session can open it while `guren dev` is not running. `--ensure` starts
 * one per checkout when none answers, and the session-start hook calls it. Read-only apart from the two page writes
 * the mounted Dev Center has; the guards restate what `McpServiceProvider` mounts in front of the handler.
 */
import { spawn } from 'node:child_process'
import { readFile, realpath, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { cliEntry, ownCliVersion } from './cli-entry'
import { createDevCenterHandler } from './dev-center'
import { boardRoute, reviewRoute } from './dev-center-links'
import { withFileLock } from './file-lock'
import { writeFileAtomic } from './plan/beside'

export const DEV_CENTER_DIR = '.guren/dev-center'
export const DEV_CENTER_STATE_FILE = `${DEV_CENTER_DIR}/server.json`
export const DEV_CENTER_HEALTH_PATH = '/_guren/dev-center.json'
const STATE_VERSION = 1

export interface DevCenterState {
  schemaVersion: typeof STATE_VERSION
  /** The Dev Center's page, `http://127.0.0.1:<port>/_guren`. */
  url: string
  pid: number
  /** The application root it serves, absolute. */
  cwd: string
  version: string | null
  startedAt: string
}

// A checkout reached through a symlink is the same checkout: its health answer names the real path.
const canonicalDir = (cwd: string): Promise<string> => realpath(resolve(cwd)).catch(() => resolve(cwd))

type Handler = { fetch(request: Request): Promise<Response> }
type PeerServer = { requestIP(request: Request): { address: string } | null }

// The loopback rule of `@guren/server`'s `loopback-guard.ts`, which the server does not export; a test holds the two alike.
const LOOPBACK_IPV4 = /^127\.\d+\.\d+\.\d+$/u
const LOOPBACK_HOSTNAMES = new Set(['localhost', '[::1]'])

export function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTNAMES.has(hostname) || LOOPBACK_IPV4.test(hostname)
}

export function isLoopbackAddress(address: string): boolean {
  const normalized = address.startsWith('::ffff:') ? address.slice('::ffff:'.length) : address
  return normalized === '::1' || LOOPBACK_IPV4.test(normalized)
}

function hostnameOf(value: string, base: boolean): string | undefined {
  try {
    return new URL(base ? `http://${value}` : value).hostname
  } catch {
    return undefined
  }
}

const refuse = (status: number, code: string, message: string) => Response.json({ schemaVersion: 1, error: { code, message } }, { status, headers: { 'Cache-Control': 'no-store' } })

/**
 * The guards in front of the handler. The peer must be loopback (a non-browser client), and so must `Host` and any
 * `Origin` (a browser page, DNS rebinding included: a rebound page sends its own name as `Host`). A write is taken
 * only from the server's own origin, as the mounted Dev Center requires.
 */
export function guardDevCenterRequest(request: Request, server: PeerServer, identity: { pid: number; cwd: string }, handler: Handler): Promise<Response> | Response {
  const peer = server.requestIP(request)?.address
  if (peer === undefined || !isLoopbackAddress(peer)) return refuse(403, 'not-loopback', 'The Dev Center answers this machine only.')
  const host = request.headers.get('host')
  const hostname = host === null ? undefined : hostnameOf(host, true)
  if (hostname === undefined || !isLoopbackHostname(hostname)) return refuse(421, 'host', 'The Dev Center answers a loopback host name only.')
  const origin = request.headers.get('origin')
  if (origin !== null && !isLoopbackHostname(hostnameOf(origin, false) ?? '')) return refuse(403, 'cross-origin', 'The Dev Center answers pages on this machine only.')
  const url = new URL(request.url)
  if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/_guren/')) return Response.redirect(new URL('/_guren', url).toString(), 302)
  if (request.method === 'GET' && url.pathname === DEV_CENTER_HEALTH_PATH) return Response.json({ schemaVersion: 1, pid: identity.pid, cwd: identity.cwd }, { headers: { 'Cache-Control': 'no-store' } })
  if (!url.pathname.startsWith('/_guren')) return refuse(404, 'not-found', 'The Dev Center serves /_guren only.')
  if (request.method === 'POST') {
    const write = reviewRoute(url.pathname)?.resource === 'feedback' || boardRoute(url.pathname)?.resource === 'ops'
    if (!write) return refuse(405, 'method', 'Only the review feedback and board edits are written here.')
    if (origin !== url.origin) return refuse(403, 'cross-origin', 'Writes are accepted from the Dev Center page only.')
  } else if (request.method !== 'GET') {
    return refuse(405, 'method', 'The Dev Center answers GET, and POST for its two writes.')
  }
  return handler.fetch(request)
}

export interface ServeOptions {
  cwd: string
  /** 0 asks the system for a free port. */
  port?: number
  handler?: Handler
}

export interface ServingDevCenter {
  state: DevCenterState
  stop(): Promise<void>
}

/** Serves the Dev Center on 127.0.0.1 and records its address, which `stop()` removes when it is still this server's. */
export async function serveDevCenter(options: ServeOptions): Promise<ServingDevCenter> {
  if (process.env.NODE_ENV === 'production') throw new Error('guren dev-center refuses NODE_ENV=production: it serves project introspection.')
  const cwd = await canonicalDir(options.cwd)
  const handler = options.handler ?? createDevCenterHandler({ cwd })
  const identity = { pid: process.pid, cwd }
  // The graph and readiness reads run a child and can outlast Bun's 10 s default.
  const server = Bun.serve({ hostname: '127.0.0.1', port: options.port ?? 0, idleTimeout: 255, fetch: (request, served) => guardDevCenterRequest(request, served, identity, handler) })
  const state: DevCenterState = { schemaVersion: STATE_VERSION, url: `http://127.0.0.1:${server.port}/_guren`, pid: process.pid, cwd, version: ownCliVersion(), startedAt: new Date().toISOString() }
  try {
    await withFileLock(join(cwd, DEV_CENTER_DIR), 'state.lock', 5000, () => writeFileAtomic(join(cwd, DEV_CENTER_STATE_FILE), `${JSON.stringify(state, null, 2)}\n`), lockedError)
  } catch (error) {
    await server.stop(true)
    throw error
  }
  return {
    state,
    async stop() {
      await server.stop(true)
      const recorded = await readDevCenterState(cwd)
      if (recorded?.pid === process.pid) await rm(join(cwd, DEV_CENTER_STATE_FILE), { force: true })
    },
  }
}

const lockedError = (who: string) => new Error(`${DEV_CENTER_DIR} is locked by ${who}`)

export async function readDevCenterState(cwd: string): Promise<DevCenterState | undefined> {
  const text = await readFile(join(resolve(cwd), DEV_CENTER_STATE_FILE), 'utf8').catch(() => undefined)
  if (text === undefined) return undefined
  try {
    const state = JSON.parse(text) as Partial<DevCenterState>
    return state.schemaVersion === STATE_VERSION && typeof state.url === 'string' && typeof state.pid === 'number' && typeof state.cwd === 'string' ? (state as DevCenterState) : undefined
  } catch {
    return undefined
  }
}

/** Whether the recorded server answers as itself: the same process, serving the same directory. */
export async function devCenterAnswers(state: DevCenterState, timeoutMs = 2000): Promise<boolean> {
  try {
    const response = await fetch(new URL(DEV_CENTER_HEALTH_PATH, state.url), { signal: AbortSignal.timeout(timeoutMs) })
    if (!response.ok) return false
    const body = (await response.json()) as { pid?: unknown; cwd?: unknown }
    return body.pid === state.pid && body.cwd === state.cwd
  } catch {
    return false
  }
}

export interface EnsureOptions {
  cwd: string
  /** How long to wait for a started server to record its address. */
  timeoutMs?: number
  /** Starts the server for `cwd`, detached; defaults to this CLI's `dev-center`. */
  start?: (cwd: string) => void
}

export type EnsureResult = { state: DevCenterState; started: boolean }

const startDetached = (cwd: string): void => {
  const child = spawn(process.execPath, [cliEntry(), 'dev-center', '--app', cwd], { cwd, detached: true, stdio: 'ignore' })
  child.unref()
}

/** The checkout's running Dev Center, or one started for it. Two sessions opening at once start one between them. */
export async function ensureDevCenter(options: EnsureOptions): Promise<EnsureResult> {
  const cwd = await canonicalDir(options.cwd)
  const timeoutMs = options.timeoutMs ?? 20_000
  return withFileLock(join(cwd, DEV_CENTER_DIR), 'ensure.lock', timeoutMs, async () => {
    const running = await readDevCenterState(cwd)
    if (running && running.cwd === cwd && (await devCenterAnswers(running))) return { state: running, started: false }
    ;(options.start ?? startDetached)(cwd)
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      await Bun.sleep(100)
      const state = await readDevCenterState(cwd)
      if (state && state.pid !== running?.pid && state.cwd === cwd && (await devCenterAnswers(state))) return { state, started: true }
    }
    throw new Error(`the Dev Center did not start within ${Math.round(timeoutMs / 1000)} s; run \`guren dev-center\` in ${cwd} to see why`)
  }, lockedError)
}

/** Stops the recorded server once it answers as itself; a stale record is removed and nothing is signalled. */
export async function stopDevCenter(cwd: string): Promise<'stopped' | 'not-running'> {
  const root = await canonicalDir(cwd)
  const state = await readDevCenterState(root)
  if (!state) return 'not-running'
  if (!(await devCenterAnswers(state))) {
    await rm(join(root, DEV_CENTER_STATE_FILE), { force: true })
    return 'not-running'
  }
  process.kill(state.pid, 'SIGTERM')
  return 'stopped'
}
