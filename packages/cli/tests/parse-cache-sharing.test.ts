import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, mock } from 'bun:test'
import * as babelParser from '@babel/parser'

// A passthrough counting parses of the sources a test registered, captured before the mock so
// the wrapper never calls itself. bun never restores mock.module; the replacement behaves as the
// real parser and holds no source a test did not register.
const realParse = babelParser.parse
const parseCounts = new Map<string, number>()
await mock.module('@babel/parser', () => ({
  ...babelParser,
  parse: (...args: Parameters<typeof realParse>) => {
    const count = parseCounts.get(args[0])
    if (count !== undefined) parseCounts.set(args[0], count + 1)
    return realParse(...args)
  },
}))

const { ParseCache, parseSourceFile } = await import('../src/parse-cache')
const { parseModelFile } = await import('../src/model-parser')
const { extractPageProps } = await import('../src/page-props-extractor')
const { createTempWorkspace } = await import('./helpers')

/** Parses of `source` from now on; every fixture below is unique to its test. */
function countParsesOf(source: string): () => number {
  parseCounts.set(source, 0)
  return () => parseCounts.get(source) ?? 0
}

const POST_MODEL = "import { defineModel } from '@guren/core'\nimport { posts } from '../../db/schema'\n\nexport class SharedPost extends defineModel(posts) {}\n"
const SHOW_PAGE = 'interface Props {\n  title: string\n}\n\nexport default function SharedShow({ title }: Props) {\n  return <h1>{title}</h1>\n}\n'

describe('ParseCache laziness', () => {
  it('parses nothing for a file only read through source()', async () => {
    const workspace = await createTempWorkspace('guren-cli-parse-cache-lazy-')
    try {
      const source = 'export class Lazy {}\n'
      const file = join(workspace.dir, 'Lazy.ts')
      await writeFile(file, source, 'utf8')

      const cache = new ParseCache()
      const parses = countParsesOf(source)
      expect(await cache.source(file)).toBe(source)
      expect(parses()).toBe(0)

      // The AST is built on first demand, from the text source() already read.
      expect((await cache.get(file))?.ast.program.body).toHaveLength(1)
      expect(parses()).toBe(1)
      expect(await cache.source(file)).toBe(source)
      expect(parses()).toBe(1)
    } finally {
      await workspace.cleanup()
    }
  })

  it('keeps the read error of an unreadable file for both accessors', async () => {
    const workspace = await createTempWorkspace('guren-cli-parse-cache-lazy-missing-')
    try {
      const file = join(workspace.dir, 'Missing.ts')
      const cache = new ParseCache()
      expect(await cache.source(file)).toBeNull()
      expect((await cache.read(file)).status).toBe('unreadable')
      expect(cache.skippedFiles()).toEqual([{ filePath: file, reason: 'unreadable' }])
    } finally {
      await workspace.cleanup()
    }
  })
})

describe('one parse per file per run', () => {
  it('parses a file once for every reader given the same cache', async () => {
    const workspace = await createTempWorkspace('guren-cli-parse-cache-shared-')
    try {
      const model = join(workspace.dir, 'app/Models/SharedPost.ts')
      const page = join(workspace.dir, 'resources/js/pages/shared/Show.tsx')
      await mkdir(join(workspace.dir, 'app/Models'), { recursive: true })
      await mkdir(join(workspace.dir, 'resources/js/pages/shared'), { recursive: true })
      await writeFile(model, POST_MODEL, 'utf8')
      await writeFile(page, SHOW_PAGE, 'utf8')

      const cache = new ParseCache()
      const modelParses = countParsesOf(POST_MODEL)
      const pageParses = countParsesOf(SHOW_PAGE)

      expect((await parseModelFile(model, cache))?.className).toBe('SharedPost')
      expect((await cache.get(model))?.ast.program.body).toHaveLength(3)
      expect((await parseModelFile(model, cache))?.className).toBe('SharedPost')
      expect(modelParses()).toBe(1)

      expect((await extractPageProps(page, 'shared/Show', cache)).rawType).toBe('{\n  title: string\n}')
      expect(await cache.get(page)).not.toBeNull()
      expect(pageParses()).toBe(1)

      // The readers record no skip in the caller's cache.
      expect(cache.skippedFiles()).toEqual([])
    } finally {
      await workspace.cleanup()
    }
  })

  it('reads the file again in a later run', async () => {
    const workspace = await createTempWorkspace('guren-cli-parse-cache-runs-')
    try {
      const model = join(workspace.dir, 'RunModel.ts')
      const first = 'export class FirstRun {}\n'
      const second = 'export class SecondRun {}\n'
      await writeFile(model, first, 'utf8')
      expect((await parseModelFile(model, new ParseCache()))?.className).toBe('FirstRun')

      await writeFile(model, second, 'utf8')
      const parses = countParsesOf(second)
      expect((await parseModelFile(model, new ParseCache()))?.className).toBe('SecondRun')
      expect(parses()).toBe(1)
    } finally {
      await workspace.cleanup()
    }
  })

  it('keeps a mutated parseSourceFile() AST out of the cache', async () => {
    const workspace = await createTempWorkspace('guren-cli-parse-cache-mutation-')
    try {
      const source = 'export class MutatedElsewhere {}\n'
      const model = join(workspace.dir, 'MutatedElsewhere.ts')
      await writeFile(model, source, 'utf8')
      const cache = new ParseCache()

      // What the change/ readers do to the AST they parse for themselves.
      const own = parseSourceFile(source, model)!
      own.program.body.length = 0

      expect((await parseModelFile(model, cache))?.className).toBe('MutatedElsewhere')
      const cached = await cache.get(model)
      expect(cached?.ast.program.body).toHaveLength(1)
      expect(parseSourceFile(source, model)).not.toBe(cached!.ast)
    } finally {
      await workspace.cleanup()
    }
  })
})

describe('ParseCache.sharing()', () => {
  it('shares reads and parses but keeps its own skips', async () => {
    const workspace = await createTempWorkspace('guren-cli-parse-cache-sharing-')
    try {
      const good = join(workspace.dir, 'SharedGood.ts')
      const broken = join(workspace.dir, 'SharedBroken.ts')
      const goodSource = 'export class SharedGood {}\n'
      await writeFile(good, goodSource, 'utf8')
      await writeFile(broken, 'export class {{{{\n', 'utf8')

      const cache = new ParseCache()
      const view = cache.sharing()
      const parses = countParsesOf(goodSource)

      const viewed = await view.get(good)
      expect((await cache.get(good))?.ast).toBe(viewed!.ast)
      expect(parses()).toBe(1)

      expect(await view.get(broken)).toBeNull()
      expect(view.skippedFiles()).toEqual([{ filePath: broken, reason: 'unparsed' }])
      expect(cache.skippedFiles()).toEqual([])
    } finally {
      await workspace.cleanup()
    }
  })
})
