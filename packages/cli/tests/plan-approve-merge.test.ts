import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

import type { GhResult, GhRunner } from '../src/github-cli'
import { approvingReviewer, formatPlanFromMerge, planApproveFromMerge } from '../src/plan-approve-merge'
import { planApproveFile } from '../src/plan-approve'
import { planReviseFile } from '../src/plan-revise'
import { planApprovalsPath, readPlanApprovalStanding, requirePlanApproval } from '../src/plan/approvals'
import { readOpenPlan } from '../src/plan/open-plan'
import { planMergeApprovalPath, planProposalPath, readPlanProposal } from '../src/plan/proposal'
import { PlanSchema } from '../src/plan/schema'
import { createTempRoot, writeWorkspaceFiles } from './helpers'
import { loadCommentsPlan, PLAN_APP_FILES, planAppState } from './plan-fixture'

let ROOT: string
const NOW = () => new Date('2026-11-30T09:00:00.000Z')
const MERGE = 'a'.repeat(40)
const HEAD = 'b'.repeat(40)
const OLD_HEAD = 'c'.repeat(40)
const COMMIT = 'd'.repeat(40)

beforeAll(async () => {
  ROOT = await createTempRoot('guren-plan-approve-merge-')
})

afterAll(async () => {
  await rm(ROOT, { recursive: true, force: true })
})

function git(dir: string, ...args: string[]): void {
  const result = Bun.spawnSync(['git', '-c', 'user.name=Proposer', '-c', 'user.email=proposer@example.com', ...args], { cwd: dir, stdout: 'pipe', stderr: 'pipe' })
  if (result.exitCode !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr.toString()}`)
}

/** A committed app with the comments plan, proposed through `plan:approve --propose`. */
async function proposedApp(name: string) {
  const app = join(ROOT, name)
  await writeWorkspaceFiles(app, { ...PLAN_APP_FILES, 'package.json': '{}', 'comments.plan.json': JSON.stringify({ ...loadCommentsPlan(), questions: [] }) })
  git(app, 'init', '-q')
  git(app, 'add', '-A')
  git(app, 'commit', '-q', '-m', 'init')
  git(app, 'config', 'user.name', 'Proposer')
  git(app, 'config', 'user.email', 'proposer@example.com')
  const plan = join(app, 'comments.plan.json')
  const report = await planApproveFile(plan, { app: planAppState(), appRoot: app, now: NOW, propose: true })
  return { app, plan, report }
}

interface Remote {
  commit?: string | null
  pulls?: Array<{ number: number; base: string; merged_at: string | null }>
  pull?: { author: string; head: string; mergeCommit: string; merged: boolean; base: string }
  files?: Record<string, string | undefined>
  reviews?: Array<{ user: string; type: string; state: string; commit: string }>
}

/** `gh` answering what `--from-merge` asks, as `--jq` would print it; anything else fails. */
function fakeGh(remote: Remote, calls: string[][] = []): GhRunner {
  const ok = (value: unknown): GhResult => ({ ok: true, stdout: `${JSON.stringify(value)}\n` })
  return async (args) => {
    calls.push([...args])
    if (args[0] === 'repo') return { ok: true, stdout: 'https://github.com/acme/app acme/app main\n' }
    const path = args.at(-1) ?? ''
    if (path.startsWith('repos/acme/app/commits?')) return ok(remote.commit ?? null)
    if (path.endsWith('/pulls') && path.startsWith('repos/acme/app/commits/')) return ok(remote.pulls ?? [])
    if (/^repos\/acme\/app\/pulls\/\d+$/u.test(path)) return remote.pull ? ok(remote.pull) : { ok: false, stderr: 'HTTP 404' }
    if (path.includes('/reviews?')) return ok(remote.reviews ?? [])
    const contents = /^repos\/acme\/app\/contents\/(.+)\?ref=(.+)$/u.exec(path)
    if (contents) {
      const file = remote.files?.[decodeURIComponent(contents[1]!)]
      return file === undefined ? { ok: false, stderr: 'HTTP 404' } : ok(Buffer.from(file).toString('base64'))
    }
    return { ok: false, stderr: `unexpected: ${args.join(' ')}` }
  }
}

/** What GitHub answers for a pull request that merged the proposal with an approving review of its last head. */
async function mergedRemote(plan: string, overrides: Partial<Remote> = {}): Promise<Remote> {
  return {
    commit: COMMIT,
    pulls: [{ number: 7, base: 'main', merged_at: '2026-11-30T08:00:00Z' }],
    pull: { author: 'proposer', head: HEAD, mergeCommit: MERGE, merged: true, base: 'main' },
    files: { 'comments.plan.json': await readFile(plan, 'utf8'), 'comments.proposal.json': await readFile(planProposalPath(plan), 'utf8') },
    reviews: [{ user: 'reviewer', type: 'User', state: 'APPROVED', commit: HEAD }],
    ...overrides,
  }
}

async function standingOf(plan: string) {
  return readPlanApprovalStanding(plan, PlanSchema.parse(JSON.parse(await readFile(plan, 'utf8'))))
}

describe('plan:approve --propose (RFC 0040 §5)', () => {
  test('should write only the proposal, leaving the plan proposed and refused by the gated commands', async () => {
    const { app, plan, report } = await proposedApp('propose')

    expect(report.proposalFile).toBe('comments.proposal.json')
    expect(await Bun.file(planApprovalsPath(plan)).exists()).toBe(false)
    const proposal = (await readPlanProposal(plan)).value
    expect(proposal).toMatchObject({ proposalVersion: 1, hash: report.plan.hash, proposedAt: NOW().toISOString() })

    expect(await standingOf(plan)).toMatchObject({ state: 'proposed', hash: report.plan.hash })
    const parsed = PlanSchema.parse(JSON.parse(await readFile(plan, 'utf8')))
    await expect(requirePlanApproval(plan, parsed, 'nothing runs')).rejects.toThrow(`guren plan:approve ${plan} --from-merge`)
    expect(await Bun.file(planMergeApprovalPath(app, plan)).exists()).toBe(false)
  })

  test('should keep a proposed plan out of the open plans, as an unapproved one', async () => {
    const { app, plan } = await proposedApp('propose-open')

    expect(await readOpenPlan(app, plan)).toEqual({ kind: 'skipped' })
  })

  test('should revise a proposed plan, whose result is proposed again by --propose', async () => {
    const { app, plan } = await proposedApp('propose-revise')
    const document = JSON.parse(await readFile(plan, 'utf8')) as { models: Array<{ id: string; columns: Array<{ id: string; type: string }> }> }
    const copy = structuredClone(document)
    copy.models.find((model) => model.id === 'model.comment')!.columns.find((column) => column.id === 'column.comment.body')!.type = 'string'
    const copyPath = join(ROOT, 'propose-revise-copy.json')
    await Bun.write(copyPath, JSON.stringify(copy))

    await planReviseFile(plan, { app, edited: copyPath, message: 'comments are short' })
    expect((await standingOf(plan))?.state).toBe('unapproved')
    git(app, 'add', '-A')
    git(app, 'commit', '-q', '-m', 'revise')

    const again = await planApproveFile(plan, { app: planAppState(), appRoot: app, now: NOW, propose: true })
    expect((await standingOf(plan))).toMatchObject({ state: 'proposed', hash: again.plan.hash })
  })

  test('should leave the plan unapproved once it is edited after the proposal', async () => {
    const { plan } = await proposedApp('propose-edited')
    const document = JSON.parse(await readFile(plan, 'utf8')) as Record<string, unknown>
    await Bun.write(plan, JSON.stringify({ ...document, title: 'Another title' }))

    expect((await standingOf(plan))?.state).toBe('unapproved')
  })
})

describe('plan:approve --from-merge (RFC 0040 §5)', () => {
  test('should approve the proposed hash from a merged pull request a person other than its author approved, and cache it', async () => {
    const { app, plan, report } = await proposedApp('merge-ok')
    const result = await planApproveFromMerge(plan, { appRoot: app, repositoryRoot: app, gh: fakeGh(await mergedRemote(plan)), now: NOW })

    expect(result.approval).toEqual({ hash: report.plan.hash, repository: 'github.com/acme/app', pull: 7, mergeCommit: MERGE, approver: 'reviewer', approvedAt: NOW().toISOString() })
    expect(result.cacheFile).toBe('.guren/plans/comments.merge-approval.json')
    expect(await readFile(join(app, '.guren/plans/.gitignore'), 'utf8')).toContain('*.merge-approval.json')
    expect(formatPlanFromMerge(result)).toContain("by reviewer's review of pull request #7 in github.com/acme/app")

    const standing = await standingOf(plan)
    expect(standing).toMatchObject({ state: 'approved', hash: report.plan.hash, approval: { approvedBy: 'reviewer', merged: { repository: 'github.com/acme/app', pull: 7, mergeCommit: MERGE } } })
    expect(await Bun.file(planApprovalsPath(plan)).exists()).toBe(false)
  })

  test('should write nothing on a dry run', async () => {
    const { app, plan } = await proposedApp('merge-dry')
    await planApproveFromMerge(plan, { appRoot: app, repositoryRoot: app, gh: fakeGh(await mergedRemote(plan)), now: NOW, dryRun: true })

    expect((await standingOf(plan))?.state).toBe('proposed')
  })

  test('should refuse a plan with no proposal at its hash before asking GitHub', async () => {
    const { app, plan } = await proposedApp('merge-no-proposal')
    await rm(planProposalPath(plan))
    const calls: string[][] = []

    await expect(planApproveFromMerge(plan, { appRoot: app, repositoryRoot: app, gh: fakeGh({}, calls) })).rejects.toThrow('has no proposal at its hash')
    expect(calls).toEqual([])
  })

  test('should refuse when the proposal is not on the default branch yet', async () => {
    const { app, plan } = await proposedApp('merge-unmerged')

    await expect(planApproveFromMerge(plan, { appRoot: app, repositoryRoot: app, gh: fakeGh(await mergedRemote(plan, { commit: null })) })).rejects.toThrow('is not on main of acme/app')
    expect((await standingOf(plan))?.state).toBe('proposed')
  })

  test('should refuse a proposal pushed straight to the default branch', async () => {
    const { app, plan } = await proposedApp('merge-direct')

    await expect(planApproveFromMerge(plan, { appRoot: app, repositoryRoot: app, gh: fakeGh(await mergedRemote(plan, { pulls: [] })) })).rejects.toThrow('a direct push approves nothing')
  })

  test('should refuse when the merged plan or proposal carries another hash', async () => {
    const { app, plan } = await proposedApp('merge-mismatch')
    const remote = await mergedRemote(plan)
    const merged = JSON.parse(remote.files!['comments.plan.json']!) as Record<string, unknown>
    remote.files!['comments.plan.json'] = JSON.stringify({ ...merged, title: 'Edited in review' })

    await expect(planApproveFromMerge(plan, { appRoot: app, repositoryRoot: app, gh: fakeGh(remote) })).rejects.toThrow('do not carry the hash')
  })

  test('should refuse a merge with no approving review by another person of the last head', async () => {
    const { app, plan } = await proposedApp('merge-reviews')
    const cases: Remote['reviews'][] = [
      [],
      [{ user: 'proposer', type: 'User', state: 'APPROVED', commit: HEAD }],
      [{ user: 'reviewer', type: 'User', state: 'APPROVED', commit: OLD_HEAD }],
      [{ user: 'helper[bot]', type: 'Bot', state: 'APPROVED', commit: HEAD }],
      [{ user: 'reviewer', type: 'User', state: 'APPROVED', commit: HEAD }, { user: 'reviewer', type: 'User', state: 'CHANGES_REQUESTED', commit: HEAD }],
    ]
    for (const reviews of cases) {
      await expect(planApproveFromMerge(plan, { appRoot: app, repositoryRoot: app, gh: fakeGh(await mergedRemote(plan, { reviews })) })).rejects.toThrow('was merged with no approving review')
    }
    expect((await standingOf(plan))?.state).toBe('proposed')
  })
})

describe('approvingReviewer', () => {
  test('should keep each reviewer\'s latest decisive review, so a comment after an approval leaves it standing', () => {
    expect(approvingReviewer([
      { user: 'ada', type: 'User', state: 'APPROVED', commit: HEAD },
      { user: 'ada', type: 'User', state: 'COMMENTED', commit: HEAD },
    ], 'proposer', HEAD)).toBe('ada')
  })

  test('should take an approval that follows a request for changes', () => {
    expect(approvingReviewer([
      { user: 'ada', type: 'User', state: 'CHANGES_REQUESTED', commit: OLD_HEAD },
      { user: 'ada', type: 'User', state: 'APPROVED', commit: HEAD },
    ], 'proposer', HEAD)).toBe('ada')
  })

  test('should ignore a dismissed approval', () => {
    expect(approvingReviewer([
      { user: 'ada', type: 'User', state: 'APPROVED', commit: HEAD },
      { user: 'ada', type: 'User', state: 'DISMISSED', commit: HEAD },
    ], 'proposer', HEAD)).toBeUndefined()
  })
})
