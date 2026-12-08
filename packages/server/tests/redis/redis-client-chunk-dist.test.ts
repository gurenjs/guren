import { describe, test, expect } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

/**
 * Pins the `redis-client` chunk group in tsdown.config.ts. A module beside
 * `createRedisClient` in its chunk (RedisSessionStore, which the root entry
 * reaches) makes every app bundler keep ioredis, a CJS external it cannot
 * tree-shake. Skipped when `dist/` is absent.
 */
const distDir = join(import.meta.dir, '../../dist')
const built = existsSync(join(distDir, 'index.js'))

const IOREDIS_IMPORT = /\bfrom\s*["']ioredis["']|\bimport\s*["']ioredis["']|require\(\s*["']ioredis["']\s*\)/
const REGION = /^\/\/#region (\S+)$/gm

function jsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return jsFiles(path)
    return entry.name.endsWith('.js') ? [path] : []
  })
}

describe.if(built)('the ioredis import in the built package', () => {
  test('should live in one chunk that holds src/redis/client.ts and nothing else', () => {
    const importers = jsFiles(distDir).filter((file) => IOREDIS_IMPORT.test(readFileSync(file, 'utf8')))
    expect(importers.map((file) => relative(distDir, file))).toHaveLength(1)

    const regions = [...readFileSync(importers[0]!, 'utf8').matchAll(REGION)].map((match) => match[1])
    expect(regions, `${relative(distDir, importers[0]!)} also holds other modules`).toEqual(['src/redis/client.ts'])
  })
})
