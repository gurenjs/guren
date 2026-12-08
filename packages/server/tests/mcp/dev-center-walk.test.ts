import { afterEach, expect, test } from 'bun:test'
import { Application } from '../../src/http/Application'
import { devCenterWriteRoute } from '../../src/mcp/endpoint'

// The auth app's session middleware signs cookies with it; set before `original`, so every test keeps it.
process.env.APP_KEY = 'base64:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='
const original = { ...process.env }
afterEach(() => { process.env = { ...original } })
const local = { server: { requestIP: () => ({ address: '127.0.0.1' }) } }
const WALK_PATHS = ['/_guren/walk/comments', '/_guren/walk/comments/walk.json', '/_guren/walk/comments/site', '/_guren/walk/comments/site/', '/_guren/walk/comments/site/assets/app.js']

test('the walk (RFC 0040 §5) is mounted behind the Dev Center guard and the MCP opt-in', async () => {
  process.env.NODE_ENV = 'development'
  process.env.GUREN_MCP = '1'
  const app = new Application()
  await app.boot()
  try {
    for (const path of WALK_PATHS) {
      const req = () => new Request(`http://localhost${path}`)
      expect((await app.fetch(req(), { server: { requestIP: () => ({ address: '203.0.113.1' }) } })).status).toBe(403)
      expect((await app.fetch(new Request(req(), { headers: { origin: 'https://hostile.example' } }), local)).status).toBe(403)
    }
    process.env.GUREN_MCP = '0'
    for (const path of WALK_PATHS) expect((await app.fetch(new Request(`http://localhost${path}`), local)).status).toBe(404)
  } finally { await app.stop() }
})

test('a walk build reaches the CLI handler in an auth app, on the terms the feedback route has', async () => {
  process.env.NODE_ENV = 'development'
  process.env.GUREN_MCP = '1'
  expect(devCenterWriteRoute('/_guren/walk/comments/build')).toBe('/_guren/walk/:slug/build')
  const app = new Application({ auth: {} })
  await app.boot()
  try {
    const post = (origin: string) => new Request('http://localhost/_guren/walk/comments/build', { method: 'POST', headers: { origin } })
    // Past CSRF and the guard: the CLI answers, and this directory has no plan named `comments`.
    const response = await app.fetch(post('http://localhost'), local)
    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ error: { code: 'no-plan' } })
    const otherPort = await app.fetch(post('http://localhost:5173'), local)
    expect(otherPort.status).toBe(403)
    expect(await otherPort.json()).toMatchObject({ error: { code: 'cross-origin' } })
    expect((await app.fetch(post('http://localhost'), { server: { requestIP: () => ({ address: '203.0.113.1' }) } })).status).toBe(403)
    // The exemption is the build route alone: the walk's JSON still needs a token for a POST.
    expect((await app.fetch(new Request('http://localhost/_guren/walk/comments/walk.json', { method: 'POST', headers: { origin: 'http://localhost' } }), local)).status).toBe(403)
  } finally { await app.stop() }
})
