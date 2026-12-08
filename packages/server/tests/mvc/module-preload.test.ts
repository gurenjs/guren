import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Application } from '../../src'
import { autoConfigureInertiaAssets } from '../../src/http/inertia-assets'
import { inertia } from '../../src/mvc/inertia/InertiaEngine'
import { readInitialPage } from '../../src/mvc/inertia/initial-page'
import { modulePreloadUrls } from '../../src/mvc/inertia/module-preload'
import type { ViteManifest } from '../../src/http/vite-manifest'

const MANIFEST: ViteManifest = {
  'resources/js/app.tsx': {
    file: 'app-A1.js',
    css: ['app-A1.css'],
    imports: ['_runtime-R1.js', '_react-vendor-V1.js'],
    dynamicImports: ['resources/js/pages/posts/Index.tsx', '_lazy-L1.js'],
  },
  '_runtime-R1.js': { file: 'runtime-R1.js' },
  '_react-vendor-V1.js': { file: 'react-vendor-V1.js', imports: ['_runtime-R1.js'] },
  '_lazy-L1.js': { file: 'lazy-L1.js' },
  'resources/js/pages/posts/Index.tsx': {
    file: 'Index-P1.js',
    imports: ['_react-vendor-V1.js', '_Layout-Y1.js'],
    dynamicImports: ['_lazy-L1.js'],
  },
  '_Layout-Y1.js': { file: 'Layout-Y1.js', imports: ['_runtime-R1.js'] },
  'resources/js/pages/Orphan.tsx': { file: 'Orphan-O1.js' },
}

describe('modulePreloadUrls', () => {
  it('lists the entry closure then the page chunk and its closure, once each', () => {
    expect(modulePreloadUrls(MANIFEST, '/public/assets/app-A1.js', 'posts/Index')).toEqual([
      '/public/assets/runtime-R1.js',
      '/public/assets/react-vendor-V1.js',
      '/public/assets/Index-P1.js',
      '/public/assets/Layout-Y1.js',
    ])
  })

  it('never follows dynamic imports', () => {
    expect(modulePreloadUrls(MANIFEST, '/public/assets/app-A1.js', 'posts/Index')).not.toContain('/public/assets/lazy-L1.js')
  })

  it('preloads the entry closure alone for a page the entry does not lazily import', () => {
    const entryOnly = ['/public/assets/runtime-R1.js', '/public/assets/react-vendor-V1.js']

    expect(modulePreloadUrls(MANIFEST, '/public/assets/app-A1.js', 'Orphan')).toEqual(entryOnly)
    expect(modulePreloadUrls(MANIFEST, '/public/assets/app-A1.js', 'missing/Page')).toEqual(entryOnly)
    expect(modulePreloadUrls(MANIFEST, '/public/assets/app-A1.js', '../../_lazy-L1')).toEqual(entryOnly)
  })

  it('preloads nothing for an entry the manifest does not hold', () => {
    expect(modulePreloadUrls(MANIFEST, '/public/assets/other.js', 'posts/Index')).toEqual([])
    expect(modulePreloadUrls(MANIFEST, 'http://localhost:5173/resources/js/app.tsx', 'posts/Index')).toEqual([])
  })
})

describe('modulepreload links in the Inertia document', () => {
  const originalEnv = { ...process.env }

  beforeEach(() => {
    process.env = { ...originalEnv }
    process.env.GUREN_INERTIA_ENTRY = '/public/assets/app-A1.js'
    process.env.GUREN_INERTIA_SSR_ENTRY = ''
    process.env.GUREN_VITE_MANIFEST = JSON.stringify(MANIFEST)
    delete process.env.GUREN_INERTIA_CLIENT_MANIFEST
  })

  afterEach(() => {
    process.env = { ...originalEnv }
  })

  async function render(component: string): Promise<string> {
    const response = await inertia(component, {}, { request: new Request('http://example.com/posts') })
    return response.text()
  }

  it('emits one modulepreload link per chunk in production and keeps the page element readable', async () => {
    process.env.NODE_ENV = 'production'

    const html = await render('posts/Index')

    expect(html.match(/<link rel="modulepreload"/gu)).toHaveLength(4)
    expect(html).toContain('<link rel="modulepreload" href="/public/assets/Index-P1.js" />')
    expect(html).toContain('<script type="module" src="/public/assets/app-A1.js"></script>')
    expect((readInitialPage(html) as { component?: string } | undefined)?.component).toBe('posts/Index')
  })

  it('emits none outside production', async () => {
    process.env.NODE_ENV = 'development'

    expect(await render('posts/Index')).not.toContain('modulepreload')
  })

  it('emits none without a client manifest to read', async () => {
    process.env.NODE_ENV = 'production'
    delete process.env.GUREN_VITE_MANIFEST

    expect(await render('posts/Index')).not.toContain('modulepreload')
  })
})

describe('autoConfigureInertiaAssets and the preload manifest', () => {
  const originalEnv = { ...process.env }
  let dir: string

  beforeEach(() => {
    process.env = { ...originalEnv }
    for (const key of ['GUREN_INERTIA_ENTRY', 'GUREN_INERTIA_CLIENT_MANIFEST', 'GUREN_VITE_MANIFEST', 'VITE_DEV_SERVER_URL']) {
      delete process.env[key]
    }
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'guren-preload-manifest-')))
    mkdirSync(join(dir, 'public/assets/.vite'), { recursive: true })
    writeFileSync(join(dir, 'public/assets/.vite/manifest.json'), JSON.stringify(MANIFEST))
  })

  afterEach(() => {
    process.env = { ...originalEnv }
    rmSync(dir, { recursive: true, force: true })
  })

  it('publishes the client manifest it found as GUREN_INERTIA_CLIENT_MANIFEST in production', () => {
    process.env.NODE_ENV = 'production'

    autoConfigureInertiaAssets(new Application(), {
      importMeta: { url: pathToFileURL(join(dir, 'src/main.ts')).href } as ImportMeta,
      publicPath: false,
      enableSsr: false,
    })

    expect(process.env.GUREN_INERTIA_CLIENT_MANIFEST).toBe(join(dir, 'public/assets/.vite/manifest.json'))
    expect(process.env.GUREN_INERTIA_ENTRY).toBe('/public/assets/app-A1.js')
  })
})
