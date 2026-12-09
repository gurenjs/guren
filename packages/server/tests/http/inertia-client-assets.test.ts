import { beforeEach, describe, expect, it } from 'bun:test'
import { dirname, join, resolve } from 'node:path'
import { Application } from '../../src'
import { resolveInertiaClientDir } from '../../src/http/dev-assets'
import { registerBuiltInertiaClient } from '../../src/http/inertia-assets'
import { useAssetFixture } from './asset-fixture'

describe('resolveInertiaClientDir', () => {
  // The bug is in the resolution, not the serving: a tsconfig `paths` entry for
  // `@guren/inertia-client/*` sends `./app` to `src/app.tsx`, yielding sources
  // rather than a build. Asserted against the package's `exports` contract so no
  // `dist/` need exist on disk.
  it('resolves the directory the package exports its built entry from', async () => {
    const clientDir = resolveInertiaClientDir()
    const packageRoot = dirname(clientDir)

    const manifest = await Bun.file(join(packageRoot, 'package.json')).json()

    expect(manifest.name).toBe('@guren/inertia-client')
    expect(resolve(packageRoot, manifest.exports['./app'].default)).toBe(join(clientDir, 'app.js'))
  })
})

// Registered directly rather than through `configureInertiaAssets`, whose
// client directory comes from `import.meta.resolve` and cannot reach a fixture.
describe('registerBuiltInertiaClient', () => {
  const fixture = useAssetFixture('guren-inertia-client-')
  let app: Application

  beforeEach(async () => {
    await fixture.write('client/app.js', 'export const booted = true\n')
    await fixture.write('client/chunk-abc.js', 'export const chunkValue = 42\n')
    await fixture.write('outside/secret.js', "export const secret = 'leaked'\n")

    // Sibling directory whose name merely extends the client's own.
    await fixture.write('client-secrets/secret.js', "export const secret = 'leaked'\n")

    fixture.symlink('outside', 'client/leak')
    fixture.symlink('outside/secret.js', 'client/linked.js')

    app = new Application()
    registerBuiltInertiaClient(app, fixture.path('client'), '/vendor/inertia-client.tsx')
  })

  it('serves the built client entry', async () => {
    const response = await app.fetch(new Request('http://example.com/vendor/inertia-client.tsx'))

    expect(response.status).toBe(200)
    expect(await response.text()).toContain('export const booted = true')
  })

  it('serves sibling chunks the client imports', async () => {
    const response = await app.fetch(new Request('http://example.com/vendor/chunk-abc.js'))

    expect(response.status).toBe(200)
    expect(await response.text()).toContain('export const chunkValue = 42')
  })

  it('returns 404 for requests escaping the client directory', async () => {
    const response = await app.fetch(new Request('http://example.com/vendor/../app.js'))

    expect(response.status).toBe(404)
  })

  it('returns 404 for a sibling directory whose name extends the client directory', async () => {
    // The doubled slash leaves the remainder after `/vendor/` absolute, so it
    // survives `resolve()` untouched and lands next to — not inside — the
    // client directory.
    const response = await app.fetch(
      new Request(`http://example.com/vendor/${fixture.root}/client-secrets/secret.js`),
    )

    expect(response.status).toBe(404)
  })

  it('returns 404 for a directory symlink leading out of the client directory', async () => {
    const response = await app.fetch(new Request('http://example.com/vendor/leak/secret.js'))

    expect(response.status).toBe(404)
  })

  it('returns 404 for a file symlink leading out of the client directory', async () => {
    const response = await app.fetch(new Request('http://example.com/vendor/linked.js'))

    expect(response.status).toBe(404)
  })
})

describe('registerBuiltInertiaClient with a client directory reached through a symlink', () => {
  const fixture = useAssetFixture('guren-inertia-client-linked-')
  let app: Application

  beforeEach(async () => {
    await fixture.write('real/client/app.js', 'export const booted = true\n')
    await fixture.write('real/client/chunk-abc.js', 'export const chunkValue = 42\n')

    // The shape a published-package install produces: `node_modules/@guren/…`
    // is a link into another tree.
    fixture.symlink('real/client', 'client-link')

    app = new Application()
    registerBuiltInertiaClient(app, fixture.path('client-link'), '/vendor/inertia-client.tsx')
  })

  it('serves the entry through the symlinked client directory', async () => {
    const response = await app.fetch(new Request('http://example.com/vendor/inertia-client.tsx'))

    expect(response.status).toBe(200)
    expect(await response.text()).toContain('export const booted = true')
  })

  it('serves chunks through the symlinked client directory', async () => {
    const response = await app.fetch(new Request('http://example.com/vendor/chunk-abc.js'))

    expect(response.status).toBe(200)
    expect(await response.text()).toContain('export const chunkValue = 42')
  })
})

// The entry is served as `app.js` whatever the installed version, so a long
// lifetime would keep the previous client in browsers after an upgrade.
describe('registerBuiltInertiaClient cache headers', () => {
  const fixture = useAssetFixture('guren-inertia-client-cache-')
  let app: Application

  beforeEach(async () => {
    await fixture.write('client/app.js', 'export const booted = true\n')

    app = new Application()
    registerBuiltInertiaClient(app, fixture.path('client'), '/vendor/inertia-client.tsx')
  })

  async function cacheControlUnder(nodeEnv: string): Promise<string | null> {
    const original = process.env.NODE_ENV
    process.env.NODE_ENV = nodeEnv

    try {
      const response = await app.fetch(new Request('http://example.com/vendor/inertia-client.tsx'))
      expect(response.status).toBe(200)
      return response.headers.get('Cache-Control')
    } finally {
      if (original === undefined) {
        delete process.env.NODE_ENV
      } else {
        process.env.NODE_ENV = original
      }
    }
  }

  it('sends a one-hour lifetime in production', async () => {
    expect(await cacheControlUnder('production')).toBe('public, max-age=3600')
  })

  it('sends the same lifetime in development', async () => {
    expect(await cacheControlUnder('development')).toBe('public, max-age=3600')
  })
})
