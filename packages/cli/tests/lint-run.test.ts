import { describe, expect, test } from 'bun:test'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { isLintable } from '../src/lint-run'

describe('isLintable', () => {
  test('should skip the Vite client build output at the project root', () => {
    expect(isLintable('public/assets/app-1a2b3c.js')).toBe(false)
    expect(isLintable('public/assets/chunks/vendor.js')).toBe(false)
  })

  test('should keep hand-written files under public/ and a nested public/assets', () => {
    expect(isLintable('public/sw.js')).toBe(true)
    expect(isLintable('public/build/app.js')).toBe(true)
    expect(isLintable('app/public/assets/x.ts')).toBe(true)
  })

  test('should skip generated and vendored trees', () => {
    expect(isLintable('.guren/pages.gen.ts')).toBe(false)
    expect(isLintable('node_modules/hono/dist/index.js')).toBe(false)
    expect(isLintable('dist/main.js')).toBe(false)
  })

  test('should skip what the shipped oxlint config ignores', async () => {
    const config = await readFile(resolve(import.meta.dir, '../templates/scaffold/lint/.oxlintrc.json'), 'utf8')
    const patterns = /"ignorePatterns":\s*(\[[^\]]*\])/u.exec(config)?.[1]
    expect(patterns).toBeDefined()
    for (const pattern of JSON.parse(patterns ?? '[]') as string[]) {
      expect(isLintable(pattern.replace(/\*\*$/u, 'file.ts'))).toBe(false)
    }
  })
})
