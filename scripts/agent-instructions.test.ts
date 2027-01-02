// Holds CLAUDE.md to what every session needs and keeps the path-scoped rules reachable.
// Limits follow code.claude.com/docs/en/memory: 200 lines per CLAUDE.md. An on-demand file is cut at 40,000 characters there; 20,000 here forces a split first.
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dir, '..')
const read = (path: string): string => readFileSync(join(root, path), 'utf8')
const tracked = Bun.spawnSync(['git', 'ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root })
  .stdout.toString().trim().split('\n').filter((path) => existsSync(join(root, path)))
const rules = tracked.filter((path) => /^\.claude\/rules\/.*\.md$/.test(path))

// Rules no file path can trigger. Everything here is paid for by every session.
const ALWAYS_LOADED = ['.claude/rules/common-pitfalls.md']

const pathsOf = (source: string): string[] => {
  const frontmatter = source.match(/^---\n([\s\S]*?)\n---\n/)?.[1]
  return frontmatter === undefined ? [] : [...frontmatter.matchAll(/^ {2}- "(.+)"$/gm)].map((match) => match[1]!)
}

describe('CLAUDE.md', () => {
  const source = read('CLAUDE.md')

  test('stays within 200 lines, 20,000 characters and 400 per line', () => {
    expect(source.split('\n').length).toBeLessThanOrEqual(200)
    expect(source.length).toBeLessThanOrEqual(20_000)
    expect(source.split('\n').filter((line) => line.length > 400)).toEqual([])
  })

  test('indexes every area rule, and no area that has none', () => {
    const indexed = [...source.matchAll(/^\| `([a-z-]+)` \|/gm)].map((match) => match[1]!)
    const files = rules.filter((path) => path.includes('/internals/')).map((path) => path.split('/').at(-1)!.replace('.md', ''))
    expect(indexed.toSorted()).toEqual(files.toSorted())
  })

  test('names only files that exist', () => {
    const index = source.slice(source.indexOf('## Index of areas'), source.indexOf('Only four skills'))
    const names = [...index.matchAll(/`([\w./-]+\.(?:ts|js|json|md))`/g)].map((match) => match[1]!)
    const missing = names.filter((name) => !tracked.some((path) => path === name || path.endsWith(`/src/${name}`)))
    expect(missing.filter((name) => !/^(config|guren|REVIEW|\.guren)/.test(name))).toEqual([])
  })
})

describe('.claude/rules', () => {
  test('always-loaded rules stay within 5,000 characters together', () => {
    expect(ALWAYS_LOADED.reduce((sum, path) => sum + read(path).length, 0)).toBeLessThanOrEqual(5_000)
  })

  for (const path of rules) {
    if (ALWAYS_LOADED.includes(path)) continue
    test(`${path} is scoped to paths that exist, under 20,000 characters`, () => {
      const source = read(path)
      const globs = pathsOf(source)
      expect(globs.length).toBeGreaterThan(0)
      expect(globs.filter((glob) => !tracked.some((file) => new Bun.Glob(glob).match(file)))).toEqual([])
      expect(source.length).toBeLessThanOrEqual(20_000)
    })
  }
})
