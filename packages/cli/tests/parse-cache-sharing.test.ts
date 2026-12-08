import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, mock } from 'bun:test'
import * as babelParser from '@babel/parser'

// A passthrough that counts, captured before the mock so the wrapper never calls itself.
// bun never restores mock.module; the replacement behaves as the real parser.
const realParse = babelParser.parse
let parseCalls = 0
await mock.module('@babel/parser', () => ({
  ...babelParser,
  parse: (...args: Parameters<typeof realParse>) => {
    parseCalls++
    return realParse(...args)
  },
}))

const { ParseCache } = await import('../src/parse-cache')
const { createTempWorkspace } = await import('./helpers')

function countParses(): () => number {
  const start = parseCalls
  return () => parseCalls - start
}

describe('ParseCache laziness', () => {
  it('parses nothing for a file only read through source()', async () => {
    const workspace = await createTempWorkspace('guren-cli-parse-cache-lazy-')
    try {
      const file = join(workspace.dir, 'Lazy.ts')
      await writeFile(file, 'export class Lazy {}\n', 'utf8')

      const cache = new ParseCache()
      const parses = countParses()
      expect(await cache.source(file)).toBe('export class Lazy {}\n')
      expect(parses()).toBe(0)

      // The AST is built on first demand, from the text source() already read.
      expect((await cache.get(file))?.ast.program.body).toHaveLength(1)
      expect(parses()).toBe(1)
      expect(await cache.source(file)).toBe('export class Lazy {}\n')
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
