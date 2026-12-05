import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import type { GhRunner } from '../src/github-cli'
import { readReleaseDoctor, recordRelease, releaseFailed, renderReleaseMarkdown, RELEASE_DIR, writeReleaseRecord } from '../src/release-record'
import { createTempRoot } from './helpers'

let root: string
let repos = 0

beforeAll(async () => {
  root = await createTempRoot('guren-release-record-')
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

async function git(cwd: string, args: string[], date = '2026-11-20T00:00:00Z'): Promise<string> {
  const env = { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }
  const proc = Bun.spawn(['git', ...args], { cwd, env, stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  if (code !== 0) throw new Error(`git ${args.join(' ')} failed with code ${code}: ${stderr}`)
  return stdout.trim()
}

async function repo(): Promise<{ dir: string; commit: (message: string, files: Record<string, string | null>) => Promise<string> }> {
  const dir = join(root, `repo-${repos++}`)
  await mkdir(dir, { recursive: true })
  await git(dir, ['init', '--initial-branch=main'])
  await git(dir, ['config', 'user.email', 'test@example.com'])
  await git(dir, ['config', 'user.name', 'Test'])
  await git(dir, ['config', 'commit.gpgsign', 'false'])
  const commit = async (message: string, files: Record<string, string | null>): Promise<string> => {
    for (const [path, content] of Object.entries(files)) {
      if (content === null) await rm(join(dir, path), { recursive: true, force: true })
      else {
        await mkdir(dirname(join(dir, path)), { recursive: true })
        await writeFile(join(dir, path), content, 'utf8')
      }
    }
    await git(dir, ['add', '-A'])
    await git(dir, ['commit', '--allow-empty', '-m', message])
    return git(dir, ['rev-parse', 'HEAD'])
  }
  return { dir, commit }
}

const CREATE = 'CREATE TABLE "posts" (\n\t"id" serial PRIMARY KEY NOT NULL,\n\t"title" text NOT NULL\n);\n'
const DROP_COLUMN = 'ALTER TABLE "posts" DROP COLUMN "title";\n'
const ADD_COLUMN = 'ALTER TABLE "posts" ADD COLUMN "body" text;\n'

describe('recordRelease (RFC 0040 §9)', () => {
  test('should list the commits since the previous release and judge each migration added since then', async () => {
    const { dir, commit } = await repo()
    const previous = await commit('feat: posts (#10)', { 'db/migrations/0000_posts/migration.sql': CREATE })
    await commit('feat: bodies (#11)', { 'db/migrations/0001_bodies/migration.sql': ADD_COLUMN })
    const head = await commit('feat: drop titles (#12)', { 'db/migrations/0002_titles/migration.sql': DROP_COLUMN })

    const record = await recordRelease(dir, { environment: 'production', since: previous, deploy: 'success', remote: false, now: new Date('2026-12-01T00:00:00Z') })

    expect(record).toMatchObject({ recordVersion: 1, commit: head, since: previous, environment: 'production', deploy: 'success', recordedAt: '2026-12-01T00:00:00.000Z' })
    expect(record.changes.status).toBe('read')
    expect(record.changes.commits.map((entry) => entry.subject)).toEqual(['feat: drop titles (#12)', 'feat: bodies (#11)'])
    expect(record.changes.unread).toEqual(['The pull requests were not looked up (--no-remote).'])
    expect(record.migrations).toMatchObject({ status: 'read', basis: 'range', impact: 'destructive' })
    expect(record.migrations.migrations.map((entry) => [entry.dir, entry.state, entry.destructive.length > 0])).toEqual([
      ['db/migrations/0001_bodies', 'added', false],
      ['db/migrations/0002_titles', 'added', true],
    ])
    expect(record.postDeploy.status).toBe('not-run')
    expect(releaseFailed(record)).toBeUndefined()
  })

  test('should list every migration of a first release, exempting what a table created in the same run loses', async () => {
    const { dir, commit } = await repo()
    await commit('feat: posts', { 'db/migrations/0000_posts/migration.sql': CREATE })
    await commit('feat: drop titles', { 'db/migrations/0001_titles/migration.sql': DROP_COLUMN })

    const record = await recordRelease(dir, { environment: 'staging', since: '', remote: false })

    expect(record.since).toBeNull()
    expect(record.changes).toMatchObject({ status: 'first', commits: [] })
    expect(record.migrations).toMatchObject({ basis: 'all', impact: 'additive' })
    expect(record.migrations.migrations.map((entry) => entry.dir)).toEqual(['db/migrations/0000_posts', 'db/migrations/0001_titles'])
  })

  test('should read an applied migration edited or deleted since the previous release as destructive', async () => {
    const { dir, commit } = await repo()
    await commit('feat: posts', { 'db/migrations/0000_posts/migration.sql': CREATE, 'db/migrations/0001_bodies/migration.sql': ADD_COLUMN })
    const previous = await git(dir, ['rev-parse', 'HEAD'])
    await commit('fix: rewrite history', { 'db/migrations/0000_posts/migration.sql': `${CREATE}-- edited\n`, 'db/migrations/0001_bodies': null })

    const record = await recordRelease(dir, { environment: 'production', since: previous, remote: false })

    expect(record.migrations.impact).toBe('destructive')
    expect(record.migrations.migrations.map((entry) => [entry.dir, entry.state])).toEqual([
      ['db/migrations/0000_posts', 'edited'],
      ['db/migrations/0001_bodies', 'removed'],
    ])
  })

  test('should list no change, and say why, for a previous release outside the history', async () => {
    const { dir, commit } = await repo()
    await commit('feat: posts', { 'a.ts': 'export const a = 1\n' })

    const record = await recordRelease(dir, { environment: 'production', since: 'f'.repeat(40), remote: false })

    expect(record.changes.status).toBe('unavailable')
    expect(record.changes.reason).toContain('is not in this checkout\'s history')
    expect(record.migrations.status).toBe('unread')
  })

  test('should refuse an environment or a previous release it could not name an artifact or a commit by', async () => {
    const { dir, commit } = await repo()
    await commit('feat: posts', {})

    await expect(recordRelease(dir, { environment: 'prod uction', remote: false })).rejects.toThrow('--environment')
    await expect(recordRelease(dir, { environment: 'production', since: 'main', remote: false })).rejects.toThrow('--since')
  })

  test('should read each pull request since the previous release with the floor its change record holds', async () => {
    const { dir, commit } = await repo()
    const previous = await commit('feat: posts', {})
    const head = await commit('feat: comments (#12)', { 'a.ts': 'export const a = 1\n' })
    await commit('chore: unrelated', { 'b.ts': 'export const b = 1\n' })
    const prHead = 'a'.repeat(40)
    const base = 'b'.repeat(40)
    const gh: GhRunner = async (args) => {
      if (args[0] === 'repo') return { ok: true, stdout: 'https://github.com/acme/shop acme/shop main\n' }
      if (args[0] === 'pr' && args[2] === '12') return { ok: true, stdout: JSON.stringify({ number: 12, title: 'feat: <img src=x> [comments](https://evil.example)', headRefOid: prHead, baseRefName: 'main' }) }
      if (args[0] === 'run') return { ok: true, stdout: JSON.stringify([{ databaseId: 7, status: 'completed', conclusion: 'success' }]) }
      const path = args.find((arg) => arg.startsWith('repos/')) ?? ''
      if (path === `repos/acme/shop/commits/${head}/pulls`) return { ok: true, stdout: '[12]' }
      if (path.endsWith('/pulls')) return { ok: true, stdout: '[]' }
      if (path.startsWith('repos/acme/shop/compare/')) return { ok: true, stdout: 'ahead\n' }
      return { ok: false, stderr: `unexpected ${args.join(' ')}` }
    }
    const downloadRecord = async () => ({ head: prHead, base, floor: 'medium', holds: [{ code: 'browser-uncovered' }], gate: { ok: true } })

    const record = await recordRelease(dir, { environment: 'production', since: previous, gh, downloadRecord })

    expect(record.changes.pulls).toEqual([{ number: 12, title: 'feat: <img src=x> [comments](https://evil.example)', floor: 'medium', holds: ['browser-uncovered'] }])
    expect(record.changes.commits.find((entry) => entry.sha === head)?.pulls).toEqual([12])
    expect(record.changes.unread).toEqual([])
    const markdown = renderReleaseMarkdown(record)
    expect(markdown).toContain('| #12 ')
    expect(markdown).not.toContain('<img')
    expect(markdown).not.toContain('[comments](')
    expect(markdown).toContain('Commits no merged pull request is tied to:')
  })

  test('should read a pull request whose run left no record as unread, never as a floor', async () => {
    const { dir, commit } = await repo()
    const previous = await commit('feat: posts', {})
    const head = await commit('feat: comments (#12)', { 'a.ts': 'export const a = 1\n' })
    const gh: GhRunner = async (args) => {
      if (args[0] === 'repo') return { ok: true, stdout: 'https://github.com/acme/shop acme/shop main\n' }
      if (args[0] === 'pr') return { ok: true, stdout: JSON.stringify({ number: 12, title: 'feat: comments', headRefOid: 'a'.repeat(40), baseRefName: 'main' }) }
      if (args[0] === 'run') return { ok: true, stdout: '[]' }
      if (args.some((arg) => arg === `repos/acme/shop/commits/${head}/pulls`)) return { ok: true, stdout: '[12]' }
      return { ok: false, stderr: 'unexpected' }
    }

    const record = await recordRelease(dir, { environment: 'production', since: previous, gh, downloadRecord: async () => undefined })

    expect(record.changes.pulls).toEqual([{ number: 12, title: 'feat: comments', floor: 'unread', unread: expect.stringContaining('no change.yml run'), holds: [] }])
  })

  test('should say the pull requests were not read when gh cannot name the repository', async () => {
    const { dir, commit } = await repo()
    const previous = await commit('feat: posts', {})
    await commit('feat: comments', { 'a.ts': 'export const a = 1\n' })

    const record = await recordRelease(dir, { environment: 'production', since: previous, gh: async () => ({ ok: false, stderr: 'gh: not logged in' }) })

    expect(record.changes.commits).toHaveLength(1)
    expect(record.changes.unread[0]).toContain('gh could not name the repository')
  })
})

describe('readReleaseDoctor', () => {
  test('should count the landmarks of a browser:doctor report and fail the record on a failed check', async () => {
    const path = join(root, 'doctor-fail.json')
    await writeFile(path, JSON.stringify({ result: 'fail', origin: 'https://shop.example', landmarksOnly: true, features: [{ status: 'pass' }, { status: 'fail' }, { status: 'auth-required' }, { status: 'skipped' }], reasons: ['A landmark failed.'] }))

    const postDeploy = await readReleaseDoctor(path)

    expect(postDeploy).toEqual({ status: 'fail', reason: 'A landmark failed.', origin: 'https://shop.example', landmarksOnly: true, features: { pass: 1, fail: 1, authRequired: 1, skipped: 1 } })
    expect(releaseFailed({ postDeploy } as Parameters<typeof releaseFailed>[0])).toContain('fail')
  })

  test('should read a missing or foreign report as unread, which fails the record, and no report as a check that did not run', async () => {
    const foreign = join(root, 'doctor-foreign.json')
    await writeFile(foreign, '{"ok":true}')

    expect((await readReleaseDoctor(join(root, 'absent.json'))).status).toBe('unread')
    expect((await readReleaseDoctor(foreign)).status).toBe('unread')
    expect(await readReleaseDoctor(undefined)).toEqual({ status: 'not-run', reason: 'No landmark check ran after the deploy.' })
    expect(releaseFailed({ postDeploy: { status: 'unread' } } as Parameters<typeof releaseFailed>[0])).toBeDefined()
  })
})

describe('writeReleaseRecord', () => {
  test('should write the JSON and the Markdown, the default directory ignoring itself', async () => {
    const { dir, commit } = await repo()
    await commit('feat: posts', {})
    const record = await recordRelease(dir, { environment: 'production', remote: false })

    const target = await writeReleaseRecord(dir, RELEASE_DIR, record)

    expect(target).toBe(join(dir, RELEASE_DIR))
    expect(JSON.parse(await readFile(join(target, 'release.json'), 'utf8'))).toMatchObject({ commit: record.commit, environment: 'production' })
    expect(await readFile(join(target, 'release.md'), 'utf8')).toContain('## Release `')
    expect(await readFile(join(target, '.gitignore'), 'utf8')).toBe('*\n')
  })
})
