/**
 * `guren dev-center` (RFC 0040 §12, "Starting it"): the Dev Center served by itself on a loopback port the system
 * picks, with no database and no boot, so a session can open it while `guren dev` is not running. `--ensure` starts
 * one per checkout when none answers, and the session-start hook calls it. Read-only apart from the two page writes
 * the mounted Dev Center has; the guards restate what `McpServiceProvider` mounts in front of the handler.
 */
import { spawn } from 'node:child_process'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { closeSync, constants, openSync } from 'node:fs'
import { lstat, mkdir, open, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { cliEntry, ownCliVersion } from './cli-entry'
import { createDevCenterHandler } from './dev-center'
import { decisionsOff, startDecisionsListener, type DecisionLogEntry, type DecisionsListener } from './dev-center-decisions'
import { boardRoute, DECISIONS_JSON_PATH, reviewRoute } from './dev-center-links'
import { withFileLock } from './file-lock'
import { isLoopbackAddress, isLoopbackHostname } from './loopback-address'

export const DEV_CENTER_DIR = '.guren/dev-center'
export const DEV_CENTER_STATE_FILE = `${DEV_CENTER_DIR}/server.json`
export const DEV_CENTER_LOG_FILE = `${DEV_CENTER_DIR}/server.log`
/** Every decision the listener took or refused, one JSON line each (RFC 0040 §12 names `.guren/decisions.log`; this directory ignores itself). */
export const DECISIONS_LOG_FILE = `${DEV_CENTER_DIR}/decisions.log`
export const DEV_CENTER_HEALTH_PATH = '/_guren/dev-center.json'
export const DEV_CENTER_STOP_PATH = '/_guren/dev-center/stop'
const TOKEN_HEADER = 'x-guren-dev-center-token'
const STATE_VERSION = 1
// The only address the server records, so a record written by hand cannot send a probe anywhere else.
const RECORDED_URL = /^http:\/\/127\.0\.0\.1:(\d{1,5})\/_guren$/u

export interface DevCenterState {
  schemaVersion: typeof STATE_VERSION
  /** The Dev Center's page, `http://127.0.0.1:<port>/_guren`. */
  url: string
  pid: number
  /** The application root it serves, as its real path. */
  cwd: string
  /** Proves a server is the one that wrote the record, and authorizes `--stop`; the health answer carries its digest only. */
  token: string
  version: string | null
  startedAt: string
}

// A checkout reached through a symlink is the same checkout: its health answer names the real path.
const canonicalDir = (cwd: string): Promise<string> => realpath(resolve(cwd)).catch(() => resolve(cwd))
const digest = (token: string): string => createHash('sha256').update(token).digest('hex')

type Handler = { fetch(request: Request): Promise<Response> }
type PeerServer = { requestIP(request: Request): { address: string } | null }
export interface DevCenterIdentity {
  pid: number
  cwd: string
  token: string
  /** Called once a `--stop` carrying the token is accepted. */
  onStop?: () => void
}

export { isLoopbackAddress, isLoopbackHostname }

function hostnameOf(value: string, base: boolean): string | undefined {
  try {
    return new URL(base ? `http://${value}` : value).hostname
  } catch {
    return undefined
  }
}

function sameToken(sent: string | null, token: string): boolean {
  if (sent === null) return false
  const a = Buffer.from(sent)
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

const refuse = (status: number, code: string, message: string) => Response.json({ schemaVersion: 1, error: { code, message } }, { status, headers: { 'Cache-Control': 'no-store' } })

/**
 * The guards in front of the handler. The peer must be loopback (a non-browser client), and so must `Host` and any
 * `Origin` (a browser page, DNS rebinding included: a rebound page sends its own name as `Host`). A write is taken
 * only from the server's own origin, as the mounted Dev Center requires; a stop only with the record's token.
 */
export function guardDevCenterRequest(request: Request, server: PeerServer, identity: DevCenterIdentity, handler: Handler): Promise<Response> | Response {
  const peer = server.requestIP(request)?.address
  if (peer === undefined || !isLoopbackAddress(peer)) return refuse(403, 'not-loopback', 'The Dev Center answers this machine only.')
  const host = request.headers.get('host')
  const hostname = host === null ? undefined : hostnameOf(host, true)
  if (hostname === undefined || !isLoopbackHostname(hostname)) return refuse(421, 'host', 'The Dev Center answers a loopback host name only.')
  const origin = request.headers.get('origin')
  if (origin !== null && !isLoopbackHostname(hostnameOf(origin, false) ?? '')) return refuse(403, 'cross-origin', 'The Dev Center answers pages on this machine only.')
  const url = new URL(request.url)
  if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/_guren/')) return Response.redirect(new URL('/_guren', url).toString(), 302)
  if (request.method === 'GET' && url.pathname === DEV_CENTER_HEALTH_PATH) {
    return Response.json({ schemaVersion: 1, pid: identity.pid, cwd: identity.cwd, token: digest(identity.token) }, { headers: { 'Cache-Control': 'no-store' } })
  }
  if (request.method === 'POST' && url.pathname === DEV_CENTER_STOP_PATH) {
    if (origin !== null || !sameToken(request.headers.get(TOKEN_HEADER), identity.token)) return refuse(403, 'token', 'A stop needs the token the record holds.')
    // After this response is written: stopping first resets the connection the caller waits on.
    setTimeout(() => identity.onStop?.(), 20)
    return Response.json({ schemaVersion: 1, stopping: true }, { status: 202 })
  }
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

const lockedError = (who: string) => new Error(`${DEV_CENTER_DIR} is locked by ${who}`)

/** `.guren/dev-center/`, refused where it or `.guren/` is a link: a checkout can track one pointing anywhere. */
async function stateDir(cwd: string): Promise<string> {
  for (const path of [join(cwd, '.guren'), join(cwd, DEV_CENTER_DIR)]) {
    const info = await lstat(path).catch(() => undefined)
    if (info?.isSymbolicLink()) throw new Error(`${path} is a symbolic link; the Dev Center records its address only in a directory of the checkout`)
  }
  const dir = join(cwd, DEV_CENTER_DIR)
  await mkdir(dir, { recursive: true })
  return dir
}

const withStateLock = async <T>(cwd: string, run: () => Promise<T>): Promise<T> => withFileLock(await stateDir(cwd), 'state.lock', 5000, run, lockedError)

/** Written beside the record and renamed over it, which replaces a link at that path rather than its target. */
async function writeRecord(cwd: string, state: DevCenterState): Promise<void> {
  const path = join(cwd, DEV_CENTER_STATE_FILE)
  const temporary = `${path}.${process.pid}.${randomBytes(4).toString('hex')}`
  await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
  await rename(temporary, path)
}

/** Removes the record only while it is still `token`'s, under the lock its writer holds. */
async function removeRecord(cwd: string, token: string): Promise<void> {
  await withStateLock(cwd, async () => {
    if ((await readDevCenterState(cwd))?.token === token) await rm(join(cwd, DEV_CENTER_STATE_FILE), { force: true })
  })
}

/** The record of `cwd`, when it is one the server could have written for this checkout. */
export async function readDevCenterState(cwd: string): Promise<DevCenterState | undefined> {
  const root = await canonicalDir(cwd)
  const text = await readFile(join(root, DEV_CENTER_STATE_FILE), 'utf8').catch(() => undefined)
  if (text === undefined) return undefined
  try {
    const state = JSON.parse(text) as Partial<DevCenterState>
    const port = typeof state.url === 'string' ? Number(RECORDED_URL.exec(state.url)?.[1]) : Number.NaN
    const valid = state.schemaVersion === STATE_VERSION && port > 0 && port < 65_536 && Number.isInteger(state.pid) && state.cwd === root && typeof state.token === 'string' && state.token.length >= 32
    return valid ? (state as DevCenterState) : undefined
  } catch {
    return undefined
  }
}

/** Whether the recorded server answers as itself: the same process and directory, holding the record's token. */
export async function devCenterAnswers(state: DevCenterState, timeoutMs = 2000): Promise<boolean> {
  try {
    const response = await fetch(new URL(DEV_CENTER_HEALTH_PATH, state.url), { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) })
    if (response.status !== 200) return false
    const body = (await response.json()) as { pid?: unknown; cwd?: unknown; token?: unknown }
    return body.pid === state.pid && body.cwd === state.cwd && body.token === digest(state.token)
  } catch {
    return false
  }
}

/**
 * Why a running Dev Center does not take the decisions this environment asks for, or `undefined`: a server the
 * session-start hook started without `GUREN_DECISIONS=1` is reused by every later start, which would open no listener.
 */
export async function decisionsMismatch(state: DevCenterState, env: NodeJS.ProcessEnv = process.env, timeoutMs = 2000): Promise<string | undefined> {
  if (decisionsOff(env) !== undefined) return undefined
  const restart = 'stop it with guren dev-center --stop, then start it again with GUREN_DECISIONS=1'
  try {
    const response = await fetch(new URL(DECISIONS_JSON_PATH, state.url), { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) })
    const body = (await response.json().catch(() => undefined)) as { origin?: unknown } | undefined
    return response.ok && typeof body?.origin === 'string' ? undefined : `the running Dev Center was started without decisions: ${restart}`
  } catch {
    return `whether the running Dev Center takes decisions could not be read: ${restart}`
  }
}

export interface ServeOptions {
  cwd: string
  /** 0 asks the system for a free port. */
  port?: number
  handler?: Handler
  /** The environment the decisions flag is read from; defaults to the process's. */
  env?: NodeJS.ProcessEnv
}

/** Appended with O_NOFOLLOW inside the checked state directory, so a tracked link at that path is refused. */
async function appendDecision(cwd: string, entry: DecisionLogEntry): Promise<void> {
  await stateDir(cwd)
  const handle = await open(join(cwd, DECISIONS_LOG_FILE), constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW, 0o600)
  try {
    await handle.write(`${JSON.stringify(entry)}\n`)
  } finally {
    await handle.close()
  }
}

export interface ServingDevCenter {
  state: DevCenterState
  /** Settles once the server stopped, by `stop()` or by a `--stop` carrying its token. */
  closed: Promise<void>
  stop(): Promise<void>
}

export type ServeResult = { serving: ServingDevCenter } | { running: DevCenterState }

/**
 * Serves the Dev Center on 127.0.0.1 and records its address, unless one already answers for the checkout, which is
 * returned instead: two starts that raced past `--ensure` leave one server.
 */
export async function serveDevCenter(options: ServeOptions): Promise<ServeResult> {
  if (process.env.NODE_ENV === 'production') throw new Error('guren dev-center refuses NODE_ENV=production: it serves project introspection.')
  const cwd = await canonicalDir(options.cwd)
  const off = decisionsOff(options.env ?? process.env)
  let decisions: DecisionsListener | undefined
  const handler = options.handler ?? createDevCenterHandler({ cwd, decisions: () => (decisions ? { origin: decisions.origin } : { off: off ?? 'The decisions listener is not open.' }) })
  const token = randomBytes(32).toString('hex')
  let stop: () => Promise<void> = async () => {}
  const identity: DevCenterIdentity = { pid: process.pid, cwd, token, onStop: () => void stop() }
  // The graph and readiness reads run a child and can outlast Bun's 10 s default.
  const server = Bun.serve({ hostname: '127.0.0.1', port: options.port ?? 0, idleTimeout: 255, fetch: (request, served) => guardDevCenterRequest(request, served, identity, handler) })
  const state: DevCenterState = { schemaVersion: STATE_VERSION, url: `http://127.0.0.1:${server.port}/_guren`, pid: process.pid, cwd, token, version: ownCliVersion(), startedAt: new Date().toISOString() }
  let running: DevCenterState | undefined
  try {
    // Bound before the record is written, so a server that publishes its address can already take decisions.
    if (off === undefined) decisions = startDecisionsListener({ cwd, log: (entry) => appendDecision(cwd, entry) })
    await withStateLock(cwd, async () => {
      const recorded = await readDevCenterState(cwd)
      if (recorded && (await devCenterAnswers(recorded))) running = recorded
      else await writeRecord(cwd, state)
    })
  } catch (error) {
    await decisions?.stop().catch(() => undefined)
    await server.stop(true)
    throw error
  }
  if (running) {
    await decisions?.stop()
    await server.stop(true)
    return { running }
  }
  let settle: () => void = () => {}
  const closed = new Promise<void>((done) => { settle = done })
  let stopping: Promise<void> | undefined
  stop = () => {
    stopping ??= (async () => {
      // Decisions first, so none is taken once a stop began; a running one finishes and logs before this returns.
      await decisions?.stop().catch(() => undefined)
      // In-flight reads finish first; a request still open after the grace period is cut.
      await Promise.race([server.stop(), Bun.sleep(2000)])
      await server.stop(true)
      await removeRecord(cwd, token).catch(() => undefined)
      settle()
    })()
    return stopping
  }
  return { serving: { state, closed, stop } }
}

export interface StartedServer {
  /** Settles with the exit code if the started process exits; never settles while it runs. */
  exited: Promise<number | null>
}

export interface EnsureOptions {
  cwd: string
  /** How long to wait for a started server to record its address. */
  timeoutMs?: number
  /** Starts the server for `cwd`, detached; defaults to this CLI's `dev-center`, its output in `server.log`. */
  start?: (cwd: string) => StartedServer | void
}

export type EnsureResult = { state: DevCenterState; started: boolean }

const startDetached = (cwd: string): StartedServer => {
  // O_NOFOLLOW: a link tracked at this path is refused rather than truncating its target.
  const log = openSync(join(cwd, DEV_CENTER_LOG_FILE), constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o600)
  try {
    const child = spawn(process.execPath, [cliEntry(), 'dev-center', '--app', cwd], { cwd, detached: true, stdio: ['ignore', log, log] })
    // A spawn that fails (a directory gone, execution denied) reports through `error`, never `exit`: read it as an exit.
    const exited = new Promise<number | null>((done) => {
      child.once('exit', (code) => done(code))
      child.once('error', () => done(null))
    })
    child.unref()
    return { exited }
  } finally {
    closeSync(log)
  }
}

/** The error the started process printed: its first `ERROR` line, else its last line. */
async function logReason(cwd: string): Promise<string> {
  const lines = (await readFile(join(cwd, DEV_CENTER_LOG_FILE), 'utf8').catch(() => '')).split('\n').map((line) => line.trim()).filter((line) => line.length > 0)
  const error = lines.find((line) => /^ERROR\b/u.test(line))
  return (error ?? lines.at(-1) ?? '').replace(/^ERROR\s+/u, '')
}

/** The checkout's running Dev Center, or one started for it. Two sessions opening at once start one between them. */
export async function ensureDevCenter(options: EnsureOptions): Promise<EnsureResult> {
  // Refused before any file is written: the server refuses it too, and a production host has no use for one.
  if (process.env.NODE_ENV === 'production') throw new Error('guren dev-center refuses NODE_ENV=production: it serves project introspection.')
  const cwd = await canonicalDir(options.cwd)
  const timeoutMs = options.timeoutMs ?? 20_000
  return withFileLock(await stateDir(cwd), 'ensure.lock', timeoutMs, async () => {
    const before = await readDevCenterState(cwd)
    if (before && (await devCenterAnswers(before))) return { state: before, started: false }
    let exited: number | null | undefined
    void (options.start ?? startDetached)(cwd)?.exited.then((code) => { exited = code })
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      await Bun.sleep(100)
      const state = await readDevCenterState(cwd)
      if (state && state.token !== before?.token && (await devCenterAnswers(state))) return { state, started: true }
      if (exited !== undefined) throw new Error(`the Dev Center exited with code ${exited} before it recorded its address${await logReason(cwd).then((reason) => (reason ? `: ${reason}` : ''))}`)
    }
    throw new Error(`the Dev Center did not start within ${Math.round(timeoutMs / 1000)} s; see ${DEV_CENTER_LOG_FILE}`)
  }, lockedError)
}

/** Stops the recorded server through its token, waiting until it stops answering; a stale record is removed. */
export async function stopDevCenter(cwd: string, timeoutMs = 10_000): Promise<'stopped' | 'not-running'> {
  const root = await canonicalDir(cwd)
  const state = await readDevCenterState(root)
  if (!state) return 'not-running'
  if (!(await devCenterAnswers(state))) {
    await removeRecord(root, state.token)
    return 'not-running'
  }
  const response = await fetch(new URL(DEV_CENTER_STOP_PATH, state.url), { method: 'POST', redirect: 'manual', headers: { [TOKEN_HEADER]: state.token }, signal: AbortSignal.timeout(2000) })
  if (response.status !== 202) throw new Error(`the Dev Center at ${state.url} refused to stop (HTTP ${response.status})`)
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!(await devCenterAnswers(state, 500))) return 'stopped'
    await Bun.sleep(100)
  }
  throw new Error(`the Dev Center at ${state.url} did not stop within ${Math.round(timeoutMs / 1000)} s`)
}
