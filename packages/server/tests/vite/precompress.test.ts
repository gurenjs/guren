import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { gurenVitePlugin } from '../../src/vite/plugin'
import { precompressCandidates, writePrecompressedSiblings, type PrecompressItem } from '../../src/vite/precompress'

const LARGE = 'export const x = 1;\n'.repeat(200)

function bundleOf(): Record<string, PrecompressItem> {
  return {
    'app-1.js': { type: 'chunk', fileName: 'app-1.js', code: LARGE },
    'app-1.css': { type: 'asset', fileName: 'app-1.css', source: `body{color:red}\n`.repeat(100) },
    'tiny-1.js': { type: 'chunk', fileName: 'tiny-1.js', code: 'export {}\n' },
    'logo-1.png': { type: 'asset', fileName: 'logo-1.png', source: new Uint8Array(4096) },
    '.vite/manifest.json': { type: 'asset', fileName: '.vite/manifest.json', source: `{"a":1}`.repeat(400) },
  }
}

describe('precompressCandidates', () => {
  it('keeps compressible files above the size floor and skips Vite bookkeeping', () => {
    expect(precompressCandidates(Object.values(bundleOf())).map((item) => item.fileName)).toEqual(['app-1.js', 'app-1.css'])
  })
})

describe('writePrecompressedSiblings', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'guren-precompress-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('writes a .br and a .gz copy that decode to the original bytes', async () => {
    const written = await writePrecompressedSiblings(dir, Object.values(bundleOf()))

    expect(written).toEqual(['app-1.css.br', 'app-1.css.gz', 'app-1.js.br', 'app-1.js.gz'])
    expect(brotliDecompressSync(readFileSync(join(dir, 'app-1.js.br'))).toString()).toBe(LARGE)
    expect(gunzipSync(readFileSync(join(dir, 'app-1.js.gz'))).toString()).toBe(LARGE)
  })

  it('skips an encoding that does not come out smaller', async () => {
    const random = crypto.getRandomValues(new Uint8Array(4096))
    const written = await writePrecompressedSiblings(dir, [{ type: 'asset', fileName: 'noise-1.json', source: random }])

    expect(written).toEqual([])
  })
})

describe('gurenVitePlugin precompress', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'guren-precompress-plugin-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  async function build(resolvedConfig: Record<string, any>, options: Parameters<typeof gurenVitePlugin>[0] = {}) {
    const plugin = gurenVitePlugin(options)
    plugin.configResolved({ root: dir, build: { outDir: dir }, ...resolvedConfig })
    await plugin.writeBundle({ dir }, bundleOf())
  }

  it('writes siblings on the client production build', async () => {
    await build({ command: 'build' })

    expect(existsSync(join(dir, 'app-1.js.br'))).toBe(true)
    expect(existsSync(join(dir, 'app-1.js.gz'))).toBe(true)
  })

  it('writes nothing when precompress is false', async () => {
    await build({ command: 'build' }, { precompress: false })

    expect(existsSync(join(dir, 'app-1.js.br'))).toBe(false)
  })

  it('writes nothing on the SSR build', async () => {
    await build({ command: 'build', build: { outDir: dir, ssr: 'resources/js/ssr.tsx' } })

    expect(existsSync(join(dir, 'app-1.js.br'))).toBe(false)
  })

  it('writes nothing under the dev server', async () => {
    await build({ command: 'serve' })

    expect(existsSync(join(dir, 'app-1.js.br'))).toBe(false)
  })
})
