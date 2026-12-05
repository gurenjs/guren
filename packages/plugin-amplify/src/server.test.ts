import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DEFAULT_CACHE_CONTROL, withDefaultCacheControl } from './server'

const SERVER_MODULE = resolve(import.meta.dir, 'server.ts')

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'guren-amplify-serve-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

async function freePort(): Promise<number> {
  return await new Promise((resolvePort, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => resolvePort(typeof address === 'object' && address ? address.port : 0))
    })
  })
}

// The handler replaces the global Request/Response and the server installs a
// process-wide SIGTERM handler, so both run in a child, never in the runner.
function runChild(body: string, env: Record<string, string> = {}): { stdout: string; stderr: string; exitCode: number } {
  const script = join(dir, 'child.ts')
  writeFileSync(script, `import * as server from ${JSON.stringify(SERVER_MODULE)}\n${body}\n`)
  const result = Bun.spawnSync({
    cmd: [process.execPath, script],
    env: { ...process.env, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  return { stdout: result.stdout.toString(), stderr: result.stderr.toString(), exitCode: result.exitCode ?? -1 }
}

describe('withDefaultCacheControl', () => {
  test('should add the default to a response that has none', () => {
    expect(withDefaultCacheControl(new Response('ok')).headers.get('cache-control')).toBe(DEFAULT_CACHE_CONTROL)
  })

  test("should keep the app's own policy", () => {
    const response = new Response('ok', { headers: { 'Cache-Control': 'public, s-maxage=60' } })
    expect(withDefaultCacheControl(response).headers.get('cache-control')).toBe('public, s-maxage=60')
  })

  test('should copy a redirect, whose headers are immutable', () => {
    const response = withDefaultCacheControl(Response.redirect('https://example.com/login', 302))
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('https://example.com/login')
    expect(response.headers.get('cache-control')).toBe(DEFAULT_CACHE_CONTROL)
  })
})

describe('createAmplifyServer', () => {
  test('should hand the app an https URL, the request alone, and keep every Set-Cookie', () => {
    const { stdout, stderr, exitCode } = runChild(`
const app = {
  async boot() {},
  fetch(request: Request, ...rest: unknown[]) {
    const headers = new Headers({ 'Content-Type': 'application/json' })
    headers.append('Set-Cookie', 'a=1')
    headers.append('Set-Cookie', 'b=2')
    return new Response(JSON.stringify({ url: request.url, extra: rest.length }), { headers })
  },
}
const http = server.createAmplifyServer(app)
await new Promise<void>((r) => http.listen(0, '127.0.0.1', () => r()))
const port = (http.address() as { port: number }).port
const { request } = await import('node:http')
const result = await new Promise<{ body: string; cookies: string[]; cacheControl: string | undefined }>((r) => {
  request({ host: '127.0.0.1', port, path: '/posts?page=2', headers: { Host: 'app.example.com' } }, (res) => {
    let body = ''
    res.setEncoding('utf8')
    res.on('data', (chunk) => { body += chunk })
    res.on('end', () => r({ body, cookies: res.headers['set-cookie'] ?? [], cacheControl: res.headers['cache-control'] }))
  }).end()
})
console.log(JSON.stringify({ ...result, body: JSON.parse(result.body) }))
http.close()
`)
    expect(stderr).toBe('')
    expect(exitCode).toBe(0)
    expect(JSON.parse(stdout)).toEqual({
      body: { url: 'https://app.example.com/posts?page=2', extra: 0 },
      cookies: ['a=1', 'b=2'],
      cacheControl: DEFAULT_CACHE_CONTROL,
    })
  })

  test('should answer 400 to a Host header that would change the URL', () => {
    const { stdout, exitCode } = runChild(`
let reached = false
const http = server.createAmplifyServer({ async boot() {}, fetch() { reached = true; return new Response('app') } })
await new Promise<void>((r) => http.listen(0, '127.0.0.1', () => r()))
const port = (http.address() as { port: number }).port
const { request } = await import('node:http')
const status = await new Promise<number>((r) => {
  request({ host: '127.0.0.1', port, path: '/', headers: { Host: 'user@evil.example' } }, (res) => { res.resume(); r(res.statusCode ?? 0) }).end()
})
console.log(JSON.stringify({ status, reached }))
http.close()
`)
    expect(exitCode).toBe(0)
    expect(JSON.parse(stdout)).toEqual({ status: 400, reached: false })
  })
})

describe('serveAmplify', () => {
  test('should refuse to start without a port', () => {
    const { stdout, exitCode } = runChild(
      `await server.serveAmplify({ async boot() {}, fetch: () => new Response('') }).catch((e: Error) => console.log(e.message))`,
      { PORT: '' },
    )
    expect(exitCode).toBe(0)
    expect(stdout).toContain('no port to listen on')
  })

  test('should reject when the app fails to boot', () => {
    const { stdout, exitCode } = runChild(
      `await server.serveAmplify({ async boot() { throw new Error('boot failed') }, fetch: () => new Response('') }, { port: 0 }).catch((e: Error) => console.log(e.message))`,
    )
    expect(exitCode).toBe(0)
    expect(stdout.trim()).toBe('boot failed')
  })

  test('should stop the app once on SIGTERM, however many arrive', async () => {
    const port = await freePort()
    const script = join(dir, 'serve.ts')
    writeFileSync(script, `import { serveAmplify } from ${JSON.stringify(SERVER_MODULE)}
let stops = 0
await serveAmplify({ async boot() {}, fetch: () => new Response('ok'), async stop() { stops++; console.log('stopped ' + stops) } })
console.log('listening')
`)
    const child = Bun.spawn({
      cmd: [process.execPath, script],
      env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const reader = child.stdout.getReader()
    const decoder = new TextDecoder()
    let output = ''
    // Each read is bounded, so a child that never prints fails the test rather than hanging it.
    const readUntil = async (needle: string | undefined, deadlineMs: number) => {
      const deadline = Date.now() + deadlineMs
      while (needle === undefined || !output.includes(needle)) {
        const left = deadline - Date.now()
        if (left <= 0) return
        const chunk = await Promise.race([reader.read(), new Promise<undefined>((r) => setTimeout(r, left))])
        if (!chunk || chunk.done) return
        output += decoder.decode(chunk.value)
      }
    }
    await readUntil('listening', 4000)
    const response = await fetch(`http://127.0.0.1:${port}/`, { headers: { Connection: 'close' } })
    expect(await response.text()).toBe('ok')

    child.kill('SIGTERM')
    child.kill('SIGTERM')
    await readUntil('stopped', 3000)
    // A second stop would print within this window; AWS, not the app, ends the process.
    await readUntil(undefined, 300)
    child.kill('SIGKILL')
    await child.exited
    expect(output.match(/stopped \d/g)).toEqual(['stopped 1'])
  }, 15_000)
})
