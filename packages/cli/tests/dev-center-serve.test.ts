import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { isLoopbackAddress as serverLoopbackAddress, isLoopbackOrigin as serverLoopbackOrigin } from '../../server/src/http/middleware/loopback-guard'
import {
  DEV_CENTER_HEALTH_PATH,
  DEV_CENTER_STATE_FILE,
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
const peer = (address: string | null) => ({ requestIP: () => (address === null ? null : { address }) })
const identity = { pid: 4242, cwd: '/app' }
const guard = (path: string, init: RequestInit & { host?: string; peer?: string | null } = {}) => {
  const headers = new Headers(init.headers)
  headers.set('host', init.host ?? '127.0.0.1:4000')
  return guardDevCenterRequest(new Request(`http://127.0.0.1:4000${path}`, { ...init, headers }), peer(init.peer === undefined ? '127.0.0.1' : init.peer), identity, answered)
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

  test('should send the root to the page, answer its health with its identity, and serve /_guren only', async () => {
    const root = await guard('/')
    expect(root.status).toBe(302)
    expect(root.headers.get('location')).toBe('http://127.0.0.1:4000/_guren')
    expect(await (await guard(DEV_CENTER_HEALTH_PATH)).json()).toEqual({ schemaVersion: 1, ...identity })
    expect((await guard('/api/posts')).status).toBe(404)
  })
})

describe('serveDevCenter, ensureDevCenter, stopDevCenter', () => {
  test('should serve on a loopback port and record the address until it stops', async () => {
    const cwd = await checkout()
    const server = await serveDevCenter({ cwd, handler: answered })
    const state = await readDevCenterState(cwd)

    expect(state).toMatchObject({ url: server.state.url, pid: process.pid, cwd })
    expect(state?.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/_guren$/)
    expect(await (await fetch(state!.url)).text()).toBe('handled')
    expect(await readFile(join(cwd, '.guren/dev-center/.gitignore'), 'utf8')).toBe('*\n')

    await server.stop()
    expect(await readDevCenterState(cwd)).toBeUndefined()
    expect(await devCenterAnswers(state!)).toBe(false)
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

  test('should start one Dev Center for a checkout and hand the same address to the next session', async () => {
    const cwd = await checkout()
    let starts = 0
    const start = () => {
      starts++
      void serveDevCenter({ cwd, handler: answered }).then((server) => serving.push(server))
    }
    const first = await ensureDevCenter({ cwd, start, timeoutMs: 5000 })
    const second = await ensureDevCenter({ cwd, start, timeoutMs: 5000 })

    expect(first.started).toBe(true)
    expect(second).toEqual({ state: first.state, started: false })
    expect(starts).toBe(1)
  })

  test('should start a new one over a record whose server no longer answers', async () => {
    const cwd = await checkout()
    await mkdir(join(cwd, '.guren/dev-center'), { recursive: true })
    const stale = { schemaVersion: 1, url: 'http://127.0.0.1:9/_guren', pid: 2_147_483_000, cwd, version: null, startedAt: '2026-11-29T00:00:00.000Z' }
    await writeFile(join(cwd, DEV_CENTER_STATE_FILE), JSON.stringify(stale))
    const result = await ensureDevCenter({ cwd, timeoutMs: 5000, start: () => void serveDevCenter({ cwd, handler: answered }).then((server) => serving.push(server)) })

    expect(result.started).toBe(true)
    expect(result.state.url).not.toBe(stale.url)
  })

  test('should signal nothing for a record whose server no longer answers, and remove it', async () => {
    const cwd = await checkout()
    await mkdir(join(cwd, '.guren/dev-center'), { recursive: true })
    await writeFile(join(cwd, DEV_CENTER_STATE_FILE), JSON.stringify({ schemaVersion: 1, url: 'http://127.0.0.1:9/_guren', pid: process.pid, cwd, version: null, startedAt: '2026-11-29T00:00:00.000Z' }))

    expect(await stopDevCenter(cwd)).toBe('not-running')
    expect(await readDevCenterState(cwd)).toBeUndefined()
  })
})
