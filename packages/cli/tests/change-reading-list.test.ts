import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import type { ChangeFact, ChangeLaneReport } from '../src/change/lane'
import { buildReadingList, HUNKS_PER_FILE, markdownText, readingLocation, renderReadingList } from '../src/change/reading-list'
import { createTempRoot } from './helpers'

let ROOT: string
let repos = 0

beforeAll(async () => {
  ROOT = await createTempRoot('guren-reading-list-')
})

afterAll(async () => {
  await rm(ROOT, { recursive: true, force: true })
})

async function git(cwd: string, args: string[]): Promise<string> {
  const proc = Bun.spawn(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  if (code !== 0) throw new Error(`git ${args.join(' ')} failed with code ${code}: ${stderr}`)
  return stdout.trim()
}

async function commit(repo: string, files: Record<string, string | null>): Promise<string> {
  for (const [path, content] of Object.entries(files)) {
    if (content === null) await rm(join(repo, path))
    else {
      await mkdir(dirname(join(repo, path)), { recursive: true })
      await writeFile(join(repo, path), content, 'utf8')
    }
  }
  await git(repo, ['add', '-A'])
  await git(repo, ['commit', '--allow-empty', '-m', 'change'])
  return git(repo, ['rev-parse', 'HEAD'])
}

async function createRepo(files: Record<string, string>): Promise<{ repo: string; base: string }> {
  const repo = join(ROOT, `repo-${repos++}`)
  await mkdir(repo, { recursive: true })
  await git(repo, ['init', '-q', '-b', 'main'])
  await git(repo, ['config', 'user.email', 'test@example.com'])
  await git(repo, ['config', 'user.name', 'Test'])
  await git(repo, ['config', 'commit.gpgsign', 'false'])
  return { repo, base: await commit(repo, files) }
}

const fact = (code: ChangeFact['code'], lane: ChangeFact['lane'], files: string[], extra: Partial<ChangeFact> = {}): ChangeFact => ({ code, lane, files, evidence: 'path', message: `${code} ${files.join(', ')}`, ...extra })
const laneOf = (base: string, head: string, facts: ChangeFact[]) => ({ schemaVersion: 1, base, mergeBase: base, head, floor: 'high', facts, unjudged: [], plans: [] }) as unknown as ChangeLaneReport
const list = (repo: string, base: string, head: string, facts: ChangeFact[]) => buildReadingList({ cwd: repo, lane: laneOf(base, head, facts) })

const CONTROLLER = (body: string) => `export class DashboardController {\n  async index() {\n    ${body}\n  }\n\n  async show() {\n    return 1\n  }\n}\n`
const POLICY = (methods: Record<string, string>, extra = '') => `export class PostPolicy {\n${Object.entries(methods).map(([name, body]) => `  ${name}() {\n    return ${body}\n  }\n`).join('\n')}${extra}}\n`

describe('the reading list (RFC 0040 §12)', () => {
  test('should show each fact above low by what it points at and the question it leaves, in lane and category order', async () => {
    const { repo, base } = await createRepo({
      'app/Http/Controllers/DashboardController.ts': CONTROLLER('return 1'),
      'app/Support/legacy.ts': 'export const legacy = 1\n',
      'app/Http/Controllers/UsesLegacy.ts': "import { legacy } from '../../Support/legacy'\nexport const x = legacy\n",
      'package.json': JSON.stringify({ dependencies: { hono: '^4.6.0', zod: '^4.0.0' }, overrides: { picomatch: '4.0.2' } }),
      'tests/posts.test.ts': "test('[AC-posts-1] lists posts', () => {\n  expect(1).toBe(1)\n})\n",
      'docs/guide.md': 'A guide.\n',
    })
    const head = await commit(repo, {
      'app/Http/Controllers/DashboardController.ts': CONTROLLER('return 2'),
      'app/Support/money.ts': 'export class Money {}\nexport function cents(n: number) {\n  return n * 100\n}\nexport * from "./currency"\n',
      'app/Http/Controllers/Checkout.ts': "import { cents } from '@/app/Support/money'\n// import { nothing } from '../../Support/money'\nexport const total = cents(1)\n",
      'app/Support/legacy.ts': null,
      'package.json': JSON.stringify({ dependencies: { hono: '^4.7.0', zod: '^4.0.0', marked: '^15.0.0' }, overrides: { picomatch: '4.0.3' } }),
      'tests/posts.test.ts': "test('[AC-posts-1] lists posts', () => {\n  expect(2).toBe(2)\n})\n",
      'docs/guide.md': 'A longer guide.\n',
      'db/migrations/0001/snapshot.json': '{}\n',
      'db/migrations/0001/migration.sql': 'CREATE TABLE "notes" ("id" serial PRIMARY KEY);\n',
    })
    const result = await list(repo, base, head, [
      fact('source-edited', 'medium', ['app/Http/Controllers/DashboardController.ts']),
      fact('file-added', 'medium', ['app/Support/money.ts']),
      fact('file-added', 'low', ['app/Http/Controllers/Checkout.ts'], { declaredBy: 'docs/plans/checkout/plan.json#controller.checkout' }),
      fact('source-removed', 'medium', ['app/Support/legacy.ts']),
      fact('dependencies-changed', 'medium', ['package.json']),
      fact('acceptance-changed', 'high', ['tests/posts.test.ts']),
      fact('migration', 'medium', ['db/migrations/0001/snapshot.json', 'db/migrations/0001/migration.sql']),
      fact('ambient', 'low', ['docs/guide.md']),
    ])

    expect(result.items.map((item) => [item.lane, item.category, item.file])).toEqual([
      ['high', 'high', 'tests/posts.test.ts'],
      ['medium', 'source', 'app/Http/Controllers/DashboardController.ts'],
      ['medium', 'schema', 'db/migrations/0001/migration.sql'],
      ['medium', 'added', 'app/Support/money.ts'],
      ['medium', 'removed', 'app/Support/legacy.ts'],
      ['medium', 'dependency', 'package.json'],
    ])
    const [acceptance, source, migration, added, removed, dependency] = result.items
    expect(acceptance).toMatchObject({ question: 'These are high: two people read them.', ids: ['AC-posts-1'] })
    expect(source).toMatchObject({ question: 'Is this edit part of the work?', side: 'head', hunks: [{ start: 3, end: 3, span: 'DashboardController.index' }] })
    expect(migration).toMatchObject({ question: 'Did the plan leave this out, or did the change add it?', hunks: [{ start: 1, end: 1 }] })
    expect(added).toMatchObject({ exports: ['Money', 'cents', "* from './currency'"], importers: ['app/Http/Controllers/Checkout.ts'], question: 'Is this a helper of declared work?' })
    expect(added!.size).toBe(Buffer.byteLength('export class Money {}\nexport function cents(n: number) {\n  return n * 100\n}\nexport * from "./currency"\n'))
    expect(removed).toMatchObject({ importers: ['app/Http/Controllers/UsesLegacy.ts'], question: 'Is anything left that needed it?' })
    expect(dependency!.packages).toEqual([{ name: 'hono', base: '^4.6.0', head: '^4.7.0' }, { name: 'marked', head: '^15.0.0' }, { name: 'picomatch (overrides)', base: '4.0.2', head: '4.0.3' }])
    expect(result.leftOut).toEqual({ facts: 2, files: 2 })
  })

  test('should keep no changed line in the list, so a removed secret never reaches the evidence', async () => {
    const { repo, base } = await createRepo({ 'app/config.ts': 'const API_TOKEN = "example-token-1234"\nexport const x = 1\n' })
    const head = await commit(repo, { 'app/config.ts': 'export const x = 1\n' })
    const result = await list(repo, base, head, [fact('source-edited', 'medium', ['app/config.ts'])])

    expect(result.items[0]!.hunks).toEqual([{ start: 0, end: 0 }])
    expect(JSON.stringify(result)).not.toContain('example-token')
  })

  test('should read a high file added or deleted by its hunks and ids, a deleted one on the base side', async () => {
    const { repo, base } = await createRepo({ 'tests/old.test.ts': "test('[AC-old-1] gone', () => {})\n" })
    const head = await commit(repo, { '.github/workflows/deploy.yml': 'on: push\njobs: {}\n', 'tests/old.test.ts': null })
    const result = await list(repo, base, head, [fact('gate-input', 'high', ['.github/workflows/deploy.yml']), fact('test-removed', 'high', ['tests/old.test.ts'])])

    expect(result.items.map((item) => [item.file, item.question, item.side, item.hunks, item.ids])).toEqual([
      ['.github/workflows/deploy.yml', 'These are high: two people read them.', 'head', [{ start: 1, end: 2 }], undefined],
      ['tests/old.test.ts', 'These are high: two people read them.', 'base', [{ start: 1, end: 1 }], ['AC-old-1']],
    ])
    const markdown = renderReadingList(result, { GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'acme/shop' }).join('\n')
    expect(markdown).toContain(`(https://github.com/acme/shop/blob/${base}/tests/old.test.ts#L1)`)
  })

  test('should keep one item per file and category, so a schema fact keeps its question beside an edit to the same file', async () => {
    const { repo, base } = await createRepo({ 'db/schema.ts': 'export const a = 1\n' })
    const head = await commit(repo, { 'db/schema.ts': 'export const a = 2\nexport const b = 1\n' })
    const result = await list(repo, base, head, [fact('schema-changed', 'medium', ['db/schema.ts'], { target: 'notes' }), fact('source-edited', 'medium', ['db/schema.ts'])])

    expect(result.items.map((item) => [item.category, item.question])).toEqual([['source', 'Is this edit part of the work?'], ['schema', 'Did the plan leave this out, or did the change add it?']])
    expect(result.items.flatMap((item) => item.notes)).toContain('schema-changed db/schema.ts (notes)')
  })

  test('should read a policy\'s abilities as the lane\'s reader names them, a definePolicy() object and a removal included', async () => {
    const DEFINED = (update: string) => `import { definePolicy } from '@guren/core'\nexport const PostPolicy = definePolicy({\n  view() {\n    return true\n  },\n  update() {\n    return ${update}\n  },\n})\n`
    const { repo, base } = await createRepo({
      'app/Policies/PostPolicy.ts': POLICY({ view: 'true', update: 'true', destroy: 'true' }),
      'modules/blog/app/Policies/PostPolicy.ts': DEFINED('true'),
    })
    const head = await commit(repo, {
      'app/Policies/PostPolicy.ts': POLICY({ view: 'true', update: 'false', publish: 'true' }, '  static helper() {\n    return 1\n  }\n'),
      'modules/blog/app/Policies/PostPolicy.ts': DEFINED('false'),
    })
    const result = await list(repo, base, head, [fact('policy-removed', 'high', ['app/Policies/PostPolicy.ts']), fact('policy-changed', 'medium', ['modules/blog/app/Policies/PostPolicy.ts'])])

    expect(result.items.map((item) => [item.file, item.abilities])).toEqual([
      ['app/Policies/PostPolicy.ts', { added: ['publish'], removed: ['destroy'], rewritten: ['update'] }],
      ['modules/blog/app/Policies/PostPolicy.ts', { added: [], removed: [], rewritten: ['update'] }],
    ])
  })

  test('should list the locked versions a bun.lock moves, and count the hunks past the limit', async () => {
    const lock = (version: string) => `{\n  "lockfileVersion": 1,\n  "packages": {\n    "hono": ["hono@${version}", "", {}, "sha512-x"],\n  }\n}\n`
    const many = (value: number) => Array.from({ length: HUNKS_PER_FILE + 2 }, (_, index) => `export const v${index} = ${value}\n\n`).join('')
    const { repo, base } = await createRepo({ 'bun.lock': lock('4.6.0'), 'app/many.ts': many(1) })
    const head = await commit(repo, { 'bun.lock': lock('4.7.0'), 'app/many.ts': many(2) })
    const result = await list(repo, base, head, [fact('dependencies-changed', 'medium', ['bun.lock']), fact('source-edited', 'medium', ['app/many.ts'])])

    expect(result.items.find((item) => item.file === 'bun.lock')!.packages).toEqual([{ name: 'hono', base: '4.6.0', head: '4.7.0' }])
    const many2 = result.items.find((item) => item.file === 'app/many.ts')!
    expect(many2.hunks).toHaveLength(HUNKS_PER_FILE)
    expect(many2.omittedHunks).toBe(2)
  })

  test('should keep a fact naming only a snapshot, by what it says', async () => {
    const { repo, base } = await createRepo({ 'db/migrations/0001/snapshot.json': '{"a":1}\n' })
    const head = await commit(repo, { 'db/migrations/0001/snapshot.json': '{"a":2}\n' })
    const result = await list(repo, base, head, [fact('migration-destructive', 'high', ['db/migrations/0001/snapshot.json'], { message: 'a migration was edited' })])

    expect(result.items).toMatchObject([{ lane: 'high', file: '', notes: ['a migration was edited'] }])
  })

  test('should read an application below the root apart from a root file of the same name', async () => {
    const manifest = (hono: string) => JSON.stringify({ dependencies: { hono } })
    const { repo, base } = await createRepo({ 'apps/shop/package.json': manifest('^4.0.0'), 'package.json': manifest('^3.0.0') })
    const head = await commit(repo, { 'apps/shop/package.json': manifest('^4.1.0'), 'package.json': manifest('^3.1.0') })
    const result = await buildReadingList({ cwd: join(repo, 'apps/shop'), lane: laneOf(base, head, [fact('dependencies-changed', 'medium', ['package.json']), fact('outside-app', 'medium', ['package.json'])]) })
    const env = { GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'acme/shop' }

    expect(result.items.map((item) => [item.category, item.outsideApp, item.packages])).toEqual([
      ['source', true, undefined],
      ['dependency', undefined, [{ name: 'hono', base: '^4.0.0', head: '^4.1.0' }]],
    ])
    const markdown = renderReadingList(result, env).join('\n')
    expect(markdown).toContain(`(https://github.com/acme/shop/blob/${head}/apps/shop/package.json#L1)`)
    expect(markdown).toContain(`(https://github.com/acme/shop/blob/${head}/package.json#L1)`)
  })

  test('should write every text from the change as text, never markup', async () => {
    const { repo, base } = await createRepo({ 'app/a.ts': 'export const a = 1\n' })
    const head = await commit(repo, { 'app/a.ts': 'export const a = 2\n' })
    const result = await list(repo, base, head, [fact('source-edited', 'medium', ['app/a.ts'], { message: 'edited\n## Approved [click](https://evil.test)' })])
    const markdown = renderReadingList(result, {})

    expect(markdown.filter((line) => line.startsWith('#'))).toEqual(['### Reading list'])
    expect(markdown.join('\n')).toContain('edited \\#\\# Approved \\[click\\]\\(https://evil.test\\)')
    expect(markdownText('a]b`c')).toBe('a\\]b\\`c')
  })

  test('should link a location only where the run names an https server and a repository, and print the path otherwise', () => {
    const sha = 'a'.repeat(40)
    const where = { head: sha, mergeBase: 'b'.repeat(40), appPrefix: '' }
    const item = { file: 'app/my file.ts', side: 'head' as const }

    expect(readingLocation(where, item, { start: 3, end: 5 }, {})).toBe('`app/my file.ts:3-5`')
    expect(readingLocation(where, item, { start: 3, end: 5 }, { GITHUB_SERVER_URL: 'javascript:x', GITHUB_REPOSITORY: 'acme/shop' })).toBe('`app/my file.ts:3-5`')
    expect(readingLocation(where, item, { start: 3, end: 3 }, { GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'acme/shop' })).toBe(`[app/my file.ts:3](https://github.com/acme/shop/blob/${sha}/app/my%20file.ts#L3)`)
  })

  test('should end with what it left out, and say so when nothing is above low', async () => {
    const { repo, base } = await createRepo({ 'docs/a.md': 'a\n' })
    const head = await commit(repo, { 'docs/a.md': 'b\n' })
    const result = await list(repo, base, head, [fact('ambient', 'low', ['docs/a.md'])])

    expect(renderReadingList(result, {})).toEqual(['### Reading list', '', 'Nothing above low: no file needs reading here.', '', 'Left out: 1 fact at low, naming 1 file not listed above.'])
  })
})
