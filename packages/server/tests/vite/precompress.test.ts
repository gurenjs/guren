import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { gurenVitePlugin } from '../../src/vite/plugin'
import { precompressCandidates, syncPrecompressedSiblings } from '../../src/vite/precompress'

const LARGE = 'export const x = 1;\n'.repeat(200)

const FILES: Record<string, string | Uint8Array> = {
  'app-1.js': LARGE,
  'app-1.css': `body{color:red}\n`.repeat(100),
  'tiny-1.js': 'export {}\n',
  'logo-1.png': new Uint8Array(4096),
  '.vite/manifest.json': `{"a":1}`.repeat(400),
}

function writeFiles(dir: string, files: Record<string, string | Uint8Array>): string[] {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), content)
  }
  return Object.keys(files)
}

function bundleOf(names: readonly string[]): Record<string, { fileName: string }> {
  return Object.fromEntries(names.map((fileName) => [fileName, { fileName }]))
}

describe('precompressCandidates', () => {
  it('keeps compressible file names and skips Vite bookkeeping', () => {
    expect(precompressCandidates(Object.keys(FILES))).toEqual(['app-1.js', 'app-1.css', 'tiny-1.js'])
  })
})

describe('syncPrecompressedSiblings', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'guren-precompress-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('writes a .br and a .gz copy that decode to the original bytes', async () => {
    const { written } = await syncPrecompressedSiblings(dir, writeFiles(dir, FILES), { compress: true })

    expect(written).toEqual(['app-1.css.br', 'app-1.css.gz', 'app-1.js.br', 'app-1.js.gz'])
    expect(brotliDecompressSync(readFileSync(join(dir, 'app-1.js.br'))).toString()).toBe(LARGE)
    expect(gunzipSync(readFileSync(join(dir, 'app-1.js.gz'))).toString()).toBe(LARGE)
  })

  it('skips an encoding that does not come out smaller', async () => {
    const names = writeFiles(dir, { 'noise-1.json': crypto.getRandomValues(new Uint8Array(4096)) })

    expect((await syncPrecompressedSiblings(dir, names, { compress: true })).written).toEqual([])
  })

  it('compresses the file on disk, not the bytes the bundle handed over', async () => {
    const onDisk = `${LARGE}//# sourceMappingURL=app-1.js.map\n`
    const names = writeFiles(dir, { 'app-1.js': onDisk })

    await syncPrecompressedSiblings(dir, names, { compress: true })

    expect(brotliDecompressSync(readFileSync(join(dir, 'app-1.js.br'))).toString()).toBe(onDisk)
    expect(gunzipSync(readFileSync(join(dir, 'app-1.js.gz'))).toString()).toBe(onDisk)
  })

  it('removes a stale sibling of an emitted file it no longer compresses', async () => {
    const names = writeFiles(dir, { 'app.js': 'export {}\n', 'noise.json': crypto.getRandomValues(new Uint8Array(4096)) })
    writeFiles(dir, { 'app.js.br': 'old', 'app.js.gz': 'old', 'noise.json.br': 'old' })

    const { removed } = await syncPrecompressedSiblings(dir, names, { compress: true })

    expect(removed).toEqual(['app.js.br', 'app.js.gz', 'noise.json.br'])
    expect(existsSync(join(dir, 'app.js.br'))).toBe(false)
    expect(existsSync(join(dir, 'noise.json.br'))).toBe(false)
  })

  it('replaces a stale sibling of a file it compresses again', async () => {
    const names = writeFiles(dir, { 'app.js': LARGE })
    writeFiles(dir, { 'app.js.br': 'old' })

    const { written, removed } = await syncPrecompressedSiblings(dir, names, { compress: true })

    expect(written).toContain('app.js.br')
    expect(removed).toEqual([])
    expect(brotliDecompressSync(readFileSync(join(dir, 'app.js.br'))).toString()).toBe(LARGE)
  })

  it('removes the siblings of emitted files when compression is off', async () => {
    const names = writeFiles(dir, { 'app.js': LARGE })
    writeFiles(dir, { 'app.js.br': 'old', 'app.js.gz': 'old' })

    const result = await syncPrecompressedSiblings(dir, names, { compress: false })

    expect(result).toEqual({ written: [], removed: ['app.js.br', 'app.js.gz'] })
  })

  it('leaves the siblings of files the build did not emit', async () => {
    const names = writeFiles(dir, { 'app.js': 'export {}\n' })
    writeFiles(dir, { 'other.js': LARGE, 'other.js.br': 'kept', 'other.js.gz': 'kept' })

    await syncPrecompressedSiblings(dir, names, { compress: false })

    expect(readFileSync(join(dir, 'other.js.br'), 'utf8')).toBe('kept')
    expect(readFileSync(join(dir, 'other.js.gz'), 'utf8')).toBe('kept')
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
    plugin.writeBundle({ dir }, bundleOf(writeFiles(dir, FILES)))
    await plugin.closeBundle()
  }

  it('writes siblings on the client production build', async () => {
    await build({ command: 'build' })

    expect(existsSync(join(dir, 'app-1.js.br'))).toBe(true)
    expect(existsSync(join(dir, 'app-1.js.gz'))).toBe(true)
  })

  it('compresses what a later writeBundle left on disk', async () => {
    const plugin = gurenVitePlugin()
    plugin.configResolved({ root: dir, build: { outDir: dir }, command: 'build' })
    plugin.writeBundle({ dir }, bundleOf(writeFiles(dir, FILES)))
    writeFileSync(join(dir, 'app-1.js'), `${LARGE}// rewritten\n`)
    await plugin.closeBundle()

    expect(gunzipSync(readFileSync(join(dir, 'app-1.js.gz'))).toString()).toBe(`${LARGE}// rewritten\n`)
  })

  it('writes nothing and removes stale siblings when precompress is false', async () => {
    writeFiles(dir, { 'app-1.js.br': 'old' })

    await build({ command: 'build' }, { precompress: false })

    expect(existsSync(join(dir, 'app-1.js.br'))).toBe(false)
    expect(existsSync(join(dir, 'app-1.js.gz'))).toBe(false)
  })

  it('writes nothing on the SSR build', async () => {
    await build({ command: 'build', build: { outDir: dir, ssr: 'resources/js/ssr.tsx' } })

    expect(existsSync(join(dir, 'app-1.js.br'))).toBe(false)
  })

  it('writes nothing for output outside the client outDir', async () => {
    const plugin = gurenVitePlugin()
    plugin.configResolved({ root: dir, build: { outDir: dir }, command: 'build' })
    const other = join(dir, 'ssr')
    plugin.writeBundle({ dir: other }, bundleOf(writeFiles(other, { 'app-1.js': LARGE })))
    await plugin.closeBundle()

    expect(existsSync(join(other, 'app-1.js.br'))).toBe(false)
  })

  it('writes nothing under the dev server', async () => {
    await build({ command: 'serve' })

    expect(existsSync(join(dir, 'app-1.js.br'))).toBe(false)
  })
})
