import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { brotliCompressSync, gzipSync } from 'node:zlib'
import { writeFile } from 'node:fs/promises'
import { Application } from '../../src'
import { configureInertiaAssets } from '../../src/http/inertia-assets'
import { useAssetFixture } from './asset-fixture'

const SOURCE = `${'export const value = "precompressed";\n'.repeat(80)}`

/**
 * The `.br`/`.gz` siblings the Vite plugin writes beside built files, served on
 * the production `/public/assets/` route by `Accept-Encoding`.
 */
describe('precompressed build assets', () => {
  const fixture = useAssetFixture('guren-precompressed-')
  const originalEnv = { ...process.env }

  beforeEach(async () => {
    process.env = { ...originalEnv }

    await fixture.write('public/assets/vendor-9a8b7c6d.js', SOURCE)
    await writeFile(fixture.path('public/assets/vendor-9a8b7c6d.js.br'), brotliCompressSync(SOURCE))
    await writeFile(fixture.path('public/assets/vendor-9a8b7c6d.js.gz'), gzipSync(SOURCE))
    await fixture.write('public/notes.txt', SOURCE)
    await writeFile(fixture.path('public/notes.txt.gz'), gzipSync(SOURCE))
  })

  afterEach(() => {
    process.env = { ...originalEnv }
  })

  function createProductionApp(): Application {
    process.env.NODE_ENV = 'production'

    const app = new Application()
    configureInertiaAssets(app, { publicDir: fixture.path('public'), inertiaClient: false })
    return app
  }

  function get(app: Application, path: string, headers: Record<string, string> = {}): Promise<Response> {
    return app.fetch(new Request(`http://example.com${path}`, { headers }))
  }

  it('serves the brotli sibling to a client that accepts br', async () => {
    const response = await get(createProductionApp(), '/public/assets/vendor-9a8b7c6d.js', { 'Accept-Encoding': 'gzip, br' })

    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Encoding')).toBe('br')
    expect(response.headers.get('Vary')).toBe('Accept-Encoding')
    expect(response.headers.get('Content-Type')).toContain('javascript')
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable')
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array(brotliCompressSync(SOURCE)))
  })

  it('serves the gzip sibling to a client that accepts gzip only', async () => {
    const response = await get(createProductionApp(), '/public/assets/vendor-9a8b7c6d.js', { 'Accept-Encoding': 'gzip' })

    expect(response.headers.get('Content-Encoding')).toBe('gzip')
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array(gzipSync(SOURCE)))
  })

  it('answers a request without Accept-Encoding with the plain file and no Vary', async () => {
    const response = await get(createProductionApp(), '/public/assets/vendor-9a8b7c6d.js')

    expect(response.headers.get('Content-Encoding')).toBeNull()
    expect(response.headers.get('Vary')).toBeNull()
    expect(await response.text()).toBe(SOURCE)
  })

  it('keeps a range request on the plain file', async () => {
    const response = await get(createProductionApp(), '/public/assets/vendor-9a8b7c6d.js', {
      'Accept-Encoding': 'br',
      Range: 'bytes=0-9',
    })

    expect(response.headers.get('Content-Encoding')).toBeNull()
  })

  it('never serves an encoded sibling outside the build output', async () => {
    const response = await get(createProductionApp(), '/public/notes.txt', { 'Accept-Encoding': 'gzip' })

    expect(response.headers.get('Content-Encoding')).toBeNull()
    expect(await response.text()).toBe(SOURCE)
  })
})
