import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { changeStats, formatChangeStats, parseStatsDate, statsWindow } from '../src/change-stats'
import { CliError } from '../src/cli-error'
import { createTempRoot } from './helpers'

const NOW = new Date('2026-12-01T00:00:00Z')

describe('statsWindow', () => {
  test('should default to the 30 days before now', () => {
    const window = statsWindow({ now: NOW })
    expect(window.since.toISOString()).toBe('2026-11-01T00:00:00.000Z')
    expect(window.until.toISOString()).toBe('2026-12-01T00:00:00.000Z')
  })

  test('should refuse a date that is not ISO 8601, which git would read as now', () => {
    expect(() => parseStatsDate('garbage', '--since')).toThrow(CliError)
    expect(() => parseStatsDate('2 weeks ago', '--since')).toThrow(CliError)
    expect(() => parseStatsDate('2026-13-40', '--since')).toThrow(CliError)
    expect(parseStatsDate('2026-11-01', '--since').toISOString()).toBe('2026-11-01T00:00:00.000Z')
  })

  test('should refuse a window whose start is not before its end', () => {
    expect(() => statsWindow({ since: '2026-12-01', until: '2026-11-01' })).toThrow(CliError)
  })
})

describe('changeStats (RFC 0040 §11)', () => {
  let root: string

  beforeAll(async () => {
    root = await createTempRoot('guren-change-stats-')
  })

  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  async function git(cwd: string, args: string[], date?: string): Promise<string> {
    const env = { ...process.env, ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}) }
    const proc = Bun.spawn(['git', ...args], { cwd, env, stdout: 'pipe', stderr: 'pipe' })
    const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    if (code !== 0) throw new Error(`git ${args.join(' ')} failed with code ${code}: ${stderr}`)
    return stdout.trim()
  }

  let repos = 0
  async function repo(): Promise<{ dir: string; commit: (message: string, files: Record<string, string>, date: string) => Promise<string> }> {
    const dir = join(root, `repo-${repos++}`)
    await mkdir(dir, { recursive: true })
    await git(dir, ['init', '--initial-branch=main'])
    await git(dir, ['config', 'user.email', 'test@example.com'])
    await git(dir, ['config', 'user.name', 'Test'])
    await git(dir, ['config', 'commit.gpgsign', 'false'])
    const commit = async (message: string, files: Record<string, string>, date: string): Promise<string> => {
      for (const [path, content] of Object.entries(files)) {
        await mkdir(dirname(join(dir, path)), { recursive: true })
        await writeFile(join(dir, path), content, 'utf8')
      }
      await git(dir, ['add', '-A'])
      await git(dir, ['commit', '--allow-empty', '-m', message], date)
      return git(dir, ['rev-parse', 'HEAD'])
    }
    return { dir, commit }
  }

  const closedDoc = '---\ntype: plan\nclosed: true\nplan_hash: abc123\n---\n\n# Comments\n'
  const lesson = (fields: string): string => `---\ntype: lesson\n${fields}\n---\n\n# A lesson\n`

  test('should list the reverts in the window with the commit each one reverts', async () => {
    const { dir, commit } = await repo()
    const reverted = await commit('feat: comments (#12)', { 'a.ts': 'export const a = 1\n' }, '2026-11-10T00:00:00Z')
    const outside = await commit('feat: posts (#13)', { 'b.ts': 'export const b = 1\n' }, '2026-10-01T00:00:00Z')
    await commit(`Revert "feat: posts (#13)"\n\nThis reverts commit ${outside}.`, { 'b.ts': '' }, '2026-10-02T00:00:00Z')
    const revert = await commit(`Revert "feat: comments (#12)" (#14)\n\nThis reverts commit ${reverted}.`, { 'a.ts': '' }, '2026-11-20T00:00:00Z')
    await commit('Revert "something gone" (#15)\n\nThis reverts commit 0123456789abcdef0123456789abcdef01234567.', { 'c.ts': '' }, '2026-11-21T00:00:00Z')

    const report = await changeStats(dir, { now: NOW })
    expect(report.unread).toEqual([])
    expect(report.reverts.map((entry) => entry.pull)).toEqual([15, 14])
    const found = report.reverts.find((entry) => entry.commit === revert)!
    expect(found.reverts).toEqual([{ commit: reverted, subject: 'feat: comments (#12)', pull: 12 }])
    expect(report.reverts.find((entry) => entry.pull === 15)!.reverts).toEqual([{ commit: '0123456789abcdef0123456789abcdef01234567' }])
    expect(formatChangeStats(report)).toContain('(not in this history)')
  })

  test('should count closed plans by when their closing document entered the history, and waivers by their date', async () => {
    const { dir, commit } = await repo()
    await commit('docs: close an old plan', { 'docs/plans/posts.plan.json': '{}\n', 'docs/plans/posts.md': closedDoc }, '2026-09-01T00:00:00Z')
    await commit('docs: close comments', {
      'docs/plans/comments/plan.json': '{}\n',
      'docs/plans/comments.md': closedDoc,
      'docs/plans/comments/decisions.json': `${JSON.stringify({
        decisionsVersion: 1,
        waivers: [
          { elementId: 'policy.comment', planHash: 'h', reason: 'next plan', at: '2026-11-15T00:00:00Z' },
          { elementId: 'column.comment.body', planHash: 'h', reason: 'old', at: '2026-08-01T00:00:00Z' },
        ],
      })}\n`,
    }, '2026-11-15T00:00:00Z')
    await writeFile(join(dir, 'docs/plans/tags.plan.json'), '{}\n', 'utf8')
    await writeFile(join(dir, 'docs/plans/tags.md'), closedDoc, 'utf8')
    await writeFile(join(dir, 'docs/plans/drafts.plan.json'), '{}\n', 'utf8')
    await writeFile(join(dir, 'docs/plans/drafts.md'), '---\ntype: plan\n---\n', 'utf8')

    const report = await changeStats(dir, { now: NOW })
    expect(report.plans.closed).toBe(3)
    expect(report.plans.closedInWindow.map((plan) => plan.slug)).toEqual(['comments'])
    expect(report.plans.uncommitted).toEqual(['docs/plans/tags.md'])
    expect(report.waivers).toEqual({ total: 2, inWindow: 1, undated: 0, byPlan: [{ plan: 'docs/plans/comments/plan.json', waivers: 2, inWindow: 1 }] })
  })

  test('should report a decision log that does not read rather than count it as no waivers', async () => {
    const { dir, commit } = await repo()
    await commit('docs: a plan', { 'docs/plans/comments.plan.json': '{}\n', 'docs/plans/comments.decisions.json': '{ not json' }, '2026-11-15T00:00:00Z')
    const report = await changeStats(dir, { now: NOW })
    expect(report.waivers.total).toBe(0)
    expect(report.unread).toHaveLength(1)
    expect(report.unread[0]).toStartWith('docs/plans/comments.plan.json: ')
  })

  test('should count lessons by status, the stable ones a check enforces, and those past their review date', async () => {
    const { dir, commit } = await repo()
    await commit('docs: lessons', {
      'docs/lessons/0001-a.md': lesson('status: stable\nrule: Load a comment through its post.\nenforcedBy: guren.arch.ts#comments\nreview: 2026-06-01'),
      'docs/lessons/0002-b.md': lesson('rule: A lesson with no status is stable.\nreview: 2027-06-01'),
      'docs/lessons/0003-c.md': lesson('status: draft\nrule: A draft.'),
      'docs/lessons/0004-d.md': lesson('status: deprecated\nrule: Retired.\nreview: 2025-01-01'),
      'docs/lessons/0005-e.md': lesson('status: proposed\nrule: Another status.'),
      'docs/adr/0001-x.md': '---\ntype: adr\nstatus: stable\n---\n\n# Not a lesson\n',
    }, '2026-11-15T00:00:00Z')
    const report = await changeStats(dir, { now: NOW })
    expect(report.lessons).toEqual({
      draft: 1,
      stable: 2,
      deprecated: 1,
      other: 1,
      enforced: 1,
      pastReview: [{ path: 'docs/lessons/0001-a.md', review: '2026-06-01' }],
    })
  })

  test('should say what it could not read outside a git repository', async () => {
    const dir = join(root, 'no-git')
    await mkdir(join(dir, 'docs/plans'), { recursive: true })
    await writeFile(join(dir, 'docs/plans/comments.plan.json'), '{}\n', 'utf8')
    await writeFile(join(dir, 'docs/plans/comments.md'), closedDoc, 'utf8')
    const report = await changeStats(dir, { now: NOW, since: '2026-11-01', until: '2026-12-01' })
    expect(report.reverts).toEqual([])
    expect(report.plans.closed).toBe(1)
    expect(report.plans.closedInWindow).toEqual([])
    expect(report.unread.some((entry) => entry.startsWith('git: '))).toBe(true)
  })
})
