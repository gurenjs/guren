import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { AppManifest } from '@guren/server'

import type { Introspection } from '../src/introspect'
import { judgePrototypeRoutes, runReleaseCheck } from '../src/release-check'
import { createTempRoot } from './helpers'

let root: string
let apps = 0

beforeAll(async () => {
  root = await createTempRoot('guren-release-check-')
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

async function app(routes: string): Promise<string> {
  const dir = join(root, `app-${apps++}`)
  await mkdir(join(dir, 'routes'), { recursive: true })
  await writeFile(join(dir, 'routes/web.ts'), routes)
  return dir
}

const WITH_PROTOTYPE = "import { prototype } from '@guren/core'\nexport function registerWebRoutes(router) {\n  router.get('/posts/new', prototype).name('posts.create')\n}\n"
const WITHOUT_PROTOTYPE = "export function registerWebRoutes(router) {\n  router.get('/posts', [PostController, 'index'])\n}\n"

function described(routes: Array<Record<string, unknown>>): () => Promise<Introspection> {
  return async () => ({ status: 'ok', manifest: { routes, providers: [], warnings: [] } as unknown as AppManifest })
}

describe('judgePrototypeRoutes (RFC 0040 §5)', () => {
  test('should read no route on the fixture as none, every route under skip as dark, and anything else as refused', () => {
    const create = { method: 'GET', path: '/posts/new', name: 'posts.create', prototype: true }
    const index = { method: 'GET', path: '/posts', name: 'posts.index' }

    expect(judgePrototypeRoutes([index], true)).toEqual({ status: 'none', routes: [] })
    expect(judgePrototypeRoutes([index, { ...create, prototypeInProduction: 'skip' }], true)).toEqual({
      status: 'dark',
      routes: [{ method: 'GET', path: '/posts/new', name: 'posts.create' }],
    })
    expect(judgePrototypeRoutes([{ ...create, prototypeInProduction: 'refuse' }], true).status).toBe('refused')
    expect(judgePrototypeRoutes([create], true).status).toBe('refused')
  })

  test('should refuse a skip it read from the routes file alone, and an unnamed route under skip', () => {
    const skipped = { method: 'GET', path: '/posts/new', name: 'posts.create', prototype: true, prototypeInProduction: 'skip' as const }

    expect(judgePrototypeRoutes([skipped], false).status).toBe('refused')
    expect(judgePrototypeRoutes([{ ...skipped, name: undefined }], true).status).toBe('refused')
  })
})

describe('runReleaseCheck', () => {
  test('should not hold an app whose routes files never pass the handler when the app cannot be introspected', async () => {
    const dir = await app(WITHOUT_PROTOTYPE)

    const check = await runReleaseCheck(dir, {
      introspect: async () => ({ status: 'failed', reason: 'import', message: 'DATABASE_URL is not set' }),
    })

    expect(check.prototype.status).toBe('none')
    expect(check.prototype.reason).toContain('DATABASE_URL is not set')
  })

  test('should hold on a prototype route a provider registers, which no routes file names', async () => {
    const dir = await app(WITHOUT_PROTOTYPE)

    const check = await runReleaseCheck(dir, {
      introspect: described([{ method: 'GET', path: '/hooks/draft', name: 'hooks.draft', prototype: true, prototypeInProduction: 'refuse' }]),
    })

    expect(check.prototype).toEqual({ status: 'refused', routes: [{ method: 'GET', path: '/hooks/draft', name: 'hooks.draft' }] })
  })

  test('should name what introspection did not run beside its verdict', async () => {
    const dir = await app(WITHOUT_PROTOTYPE)

    const check = await runReleaseCheck(dir, {
      introspect: async () => ({ status: 'ok', manifest: { routes: [], providers: [], warnings: [{ code: 'boot-callback-skipped', message: '' }] } as unknown as AppManifest }),
    })

    expect(check.prototype.status).toBe('none')
    expect(check.prototype.reason).toContain('createApp({ boot })')
  })

  test('should read the routes the introspected app leaves dark', async () => {
    const dir = await app(WITH_PROTOTYPE)

    const check = await runReleaseCheck(dir, {
      introspect: described([{ method: 'GET', path: '/posts/new', name: 'posts.create', prototype: true, prototypeInProduction: 'skip' }]),
    })

    expect(check.prototype).toEqual({ status: 'dark', routes: [{ method: 'GET', path: '/posts/new', name: 'posts.create' }] })
  })

  test('should hold the release on routes a production boot refuses', async () => {
    const dir = await app(WITH_PROTOTYPE)

    const check = await runReleaseCheck(dir, {
      introspect: described([{ method: 'GET', path: '/posts/new', name: 'posts.create', prototype: true, prototypeInProduction: 'refuse' }]),
    })

    expect(check.prototype.status).toBe('refused')
  })

  test('should read a failed introspection as unread, never as no route, when the source passes the handler', async () => {
    const dir = await app(WITH_PROTOTYPE)

    const check = await runReleaseCheck(dir, {
      introspect: async () => ({ status: 'failed', reason: 'import', message: 'Cannot find module ./missing' }),
    })

    expect(check.prototype.status).toBe('unread')
    expect(check.prototype.reason).toContain('Cannot find module ./missing')
    expect(check.prototype.routes).toEqual([])
  })
})
