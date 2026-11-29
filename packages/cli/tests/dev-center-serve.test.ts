import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { lstat, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { isLoopbackAddress as serverLoopbackAddress, isLoopbackOrigin as serverLoopbackOrigin } from '../../server/src/http/middleware/loopback-guard'
import {
  DEV_CENTER_HEALTH_PATH,
  DEV_CENTER_STATE_FILE,
  DEV_CENTER_STOP_PATH,
  devCenterAnswers,
  ensureDevCenter,
  guardDevCenterRequest,
  isLoopbackAddress,
  isLoopbackHostname,
  readDevCenterState,
  serveDevCenter,
  stopDevCenter,
  type ServingDevCenter,
} from '../src/dev-center-serve'
import { createTempRoot } from './helpers'

let root: string
let dirs = 0
const serving: ServingDevCenter[] = []

beforeAll(async () => {
  root = await createTempRoot('guren-dev-center-serve-')
})

afterEach(async () => {
  for (const server of serving.splice(0)) await server.stop()
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

async function checkout(): Promise<string> {
  const dir = join(root, `app-${dirs++}`)
  await mkdir(dir, { recursive: true })
  return realpath(dir)
}

const answered = { fetch: async () => new Response('handled') }

async function serve(cwd: string): Promise<ServingDevCenter> {
  const result = await serveDevCenter({ cwd, handler: answered })
  if (!('serving' in result)) throw new Error(`expected to serve, found ${result.running.url}`)
  serving.push(result.serving)
  return result.serving
}

const TOKEN = 'a'.repeat(64)
const peer = (address: string | null) => ({ requestIP: () => (address === null ? null : { address }) })
const guard = (path: string, init: RequestInit & { host?: string; peer?: string | null; onStop?: () => void } = {}) => {
  const headers = new Headers(init.headers)
  headers.set('host', init.host ?? '127.0.0.1:4000')
  const identity = { pid: 4242, cwd: '/app', token: TOKEN, onStop: init.onStop }
  return guardDevCenterRequest(new Request(`http://127.0.0.1:4000${path}`, { ...init, headers }), peer(init.peer === undefined ? '127.0.0.1' : init.peer), identity, answered)
}

const record = (cwd: string, overrides: Record<string, unknown> = {}) => ({ schemaVersion: 1, url: 'http://127.0.0.1:9/_guren', pid: process.pid, cwd, token: TOKEN, version: null, startedAt: '2026-11-29T00:00:00.000Z', ...overrides })
async function writeState(cwd: string, state: unknown): Promise<void> {
  await mkdir(join(cwd, '.guren/dev-center'), { recursive: true })
  await writeFile(join(cwd, DEV_CENTER_STATE_FILE), JSON.stringify(state))
}

describe('guardDevCenterRequest (RFC 0040 §12)', () => {
  test('should hold the loopback rule the server mounts its Dev Center behind', () => {
    for (const address of ['127.0.0.1', '127.8.0.3', '::1', '::ffff:127.0.0.1', '10.0.0.2', '::ffff:192.168.0.1', '0.0.0.0', 'localhost']) {
      expect(isLoopbackAddress(address)).toBe(serverLoopbackAddress(address))
    }
    for (const hostname of ['localhost', '127.0.0.1', '[::1]', 'evil.test', 'localhost.evil.test', '127.0.0.1.nip.io']) {
      expect(isLoopbackHostname(hostname)).toBe(serverLoopbackOrigin(`http://${hostname}:4000`))
    }
  })

  test('should refuse a peer, a Host or an Origin that is not this machine', async () => {
    expect((await guard('/_guren', { peer: '10.0.0.2' })).status).toBe(403)
    expect((await guard('/_guren', { peer: null })).status).toBe(403)
    expect((await guard('/_guren', { host: 'rebound.evil.test:4000' })).status).toBe(421)
    expect((await guard('/_guren', { headers: { origin: 'https://evil.test' } })).status).toBe(403)
    expect(await (await guard('/_guren', { host: 'localhost:4000' })).text()).toBe('handled')
  })

  test('should take the two page writes from its own origin only, and no other method', async () => {
    const feedback = '/_guren/plans/checkout/feedback'
    expect((await guard(feedback, { method: 'POST' })).status).toBe(403)
    expect((await guard(feedback, { method: 'POST', headers: { origin: 'http://127.0.0.1:5173' } })).status).toBe(403)
    expect(await (await guard(feedback, { method: 'POST', headers: { origin: 'http://127.0.0.1:4000' } })).text()).toBe('handled')
    expect(await (await guard('/_guren/boards/flow/ops', { method: 'POST', headers: { origin: 'http://127.0.0.1:4000' } })).text()).toBe('handled')
    expect((await guard('/_guren/plans/checkout/readiness/approve', { method: 'POST', headers: { origin: 'http://127.0.0.1:4000' } })).status).toBe(405)
    expect((await guard('/_guren', { method: 'DELETE' })).status).toBe(405)
  })

  test('should stop only for the record\'s token, sent by a client that is no page', async () => {
    let stops = 0
    const onStop = () => { stops++ }
    expect((await guard(DEV_CENTER_STOP_PATH, { method: 'POST', onStop })).status).toBe(403)
    expect((await guard(DEV_CENTER_STOP_PATH, { method: 'POST', onStop, headers: { 'x-guren-dev-center-token': 'b'.repeat(64) } })).status).toBe(403)
    expect((await guard(DEV_CENTER_STOP_PATH, { method: 'POST', onStop, headers: { 'x-guren-dev-center-token': TOKEN, origin: 'http://127.0.0.1:4000' } })).status).toBe(403)
    expect((await guard(DEV_CENTER_STOP_PATH, { method: 'POST', onStop, headers: { 'x-guren-dev-center-token': TOKEN } })).status).toBe(202)
    await Bun.sleep(50)
    expect(stops).toBe(1)
  })

  test('should send the root to the page, answer its health with a digest of its token, and serve /_guren only', async () => {
    const page = await guard('/')
    expect(page.status).toBe(302)
    expect(page.headers.get('location')).toBe('http://127.0.0.1:4000/_guren')
    const health = (await (await guard(DEV_CENTER_HEALTH_PATH)).json()) as Record<string, unknown>
    expect(health).toMatchObject({ pid: 4242, cwd: '/app' })
    expect(health.token).not.toBe(TOKEN)
    expect((await guard('/api/posts')).status).toBe(404)
  })
})

describe('serveDevCenter, ensureDevCenter, stopDevCenter', () => {
  test('should serve on a loopback port and record the address until it stops', async () => {
    const cwd = await checkout()
    const server = await serve(cwd)
    const state = await readDevCenterState(cwd)

    expect(state).toEqual(server.state)
    expect(state?.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/_guren$/)
    expect(await (await fetch(state!.url)).text()).toBe('handled')
    expect(await readFile(join(cwd, '.guren/dev-center/.gitignore'), 'utf8')).toBe('*\n')

    await server.stop()
    await server.closed
    expect(await readDevCenterState(cwd)).toBeUndefined()
    expect(await devCenterAnswers(state!)).toBe(false)
  })

  test('should yield to a server already answering for the checkout', async () => {
    const cwd = await checkout()
    const first = await serve(cwd)
    const second = await serveDevCenter({ cwd, handler: answered })

    expect(second).toEqual({ running: first.state })
  })

  test('should refuse to serve under NODE_ENV=production', async () => {
    const before = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'
    try {
      await expect(serveDevCenter({ cwd: await checkout(), handler: answered })).rejects.toThrow('NODE_ENV=production')
    } finally {
      process.env.NODE_ENV = before
    }
  })

  test('should replace a link at the record\'s path rather than write through it, and refuse a linked directory', async () => {
    const cwd = await checkout()
    const outside = join(await checkout(), 'precious.txt')
    await writeFile(outside, 'keep me\n')
    await mkdir(join(cwd, '.guren/dev-center'), { recursive: true })
    await symlink(outside, join(cwd, DEV_CENTER_STATE_FILE))
    await serve(cwd)

    expect(await readFile(outside, 'utf8')).toBe('keep me\n')
    expect((await lstat(join(cwd, DEV_CENTER_STATE_FILE))).isSymbolicLink()).toBe(false)

    const linked = await checkout()
    await mkdir(join(linked, '.guren'), { recursive: true })
    await symlink(await checkout(), join(linked, '.guren/dev-center'))
    await expect(serveDevCenter({ cwd: linked, handler: answered })).rejects.toThrow('symbolic link')
  })

  test('should read no record that names another checkout, another address or no token', async () => {
    const cwd = await checkout()
    for (const forged of [record('/elsewhere'), record(cwd, { url: 'http://evil.test:80/_guren' }), record(cwd, { url: 'http://127.0.0.1:4000/_guren/../x' }), record(cwd, { token: undefined })]) {
      await writeState(cwd, forged)
      expect(await readDevCenterState(cwd)).toBeUndefined()
    }
    await writeState(cwd, record(cwd))
    expect(await readDevCenterState(cwd)).toMatchObject({ cwd })
  })

  test('should start one Dev Center for a checkout, however many sessions ask at once', async () => {
    const cwd = await checkout()
    let starts = 0
    const start = () => {
      starts++
      void serve(cwd)
    }
    const [first, second] = await Promise.all([ensureDevCenter({ cwd, start, timeoutMs: 5000 }), ensureDevCenter({ cwd, start, timeoutMs: 5000 })])
    const third = await ensureDevCenter({ cwd, start, timeoutMs: 5000 })

    expect(starts).toBe(1)
    expect(second.state).toEqual(first.state)
    expect(third).toEqual({ state: first.state, started: false })
  })

  test('should start a new one over a record whose server no longer answers', async () => {
    const cwd = await checkout()
    await writeState(cwd, record(cwd))
    const result = await ensureDevCenter({ cwd, timeoutMs: 5000, start: () => void serve(cwd) })

    expect(result.started).toBe(true)
    expect(result.state.token).not.toBe(TOKEN)
  })

  test('should report a start that exited before recording its address at once, not at the deadline', async () => {
    const cwd = await checkout()
    const began = Date.now()

    await expect(ensureDevCenter({ cwd, timeoutMs: 10_000, start: () => ({ exited: Promise.resolve(3) }) })).rejects.toThrow('exited with code 3')
    expect(Date.now() - began).toBeLessThan(5000)
  })

  test('should stop a running server through its token and wait until it no longer answers', async () => {
    const cwd = await checkout()
    const server = await serve(cwd)

    expect(await stopDevCenter(cwd)).toBe('stopped')
    await server.closed
    expect(await readDevCenterState(cwd)).toBeUndefined()
  })

  test('should signal nothing for a record whose server no longer answers, and remove it', async () => {
    const cwd = await checkout()
    await writeState(cwd, record(cwd))

    expect(await stopDevCenter(cwd)).toBe('not-running')
    expect(await readDevCenterState(cwd)).toBeUndefined()
  })
})
