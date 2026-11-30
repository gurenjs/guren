import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

import type { GhResult, GhRunner } from '../src/github-cli'
import { approvingReviewer, formatPlanFromMerge, planApproveFromMerge } from '../src/plan-approve-merge'
import { planApproveFile } from '../src/plan-approve'
import { planReviseFile } from '../src/plan-revise'
import { planApprovalsPath, readPlanApprovalStanding, requirePlanApproval } from '../src/plan/approvals'
import { readOpenPlan } from '../src/plan/open-plan'
import { planMergeApprovalPath, planProposalDigest, planProposalPath, readPlanProposal } from '../src/plan/proposal'
import { PlanDraftSchema, PlanSchema } from '../src/plan/schema'
import { createTempRoot, writeWorkspaceFiles } from './helpers'
import { loadCommentsPlan, PLAN_APP_FILES, planAppState } from './plan-fixture'

let ROOT: string
const NOW = () => new Date('2026-11-30T09:00:00.000Z')
const MERGE = 'a'.repeat(40)
const HEAD = 'b'.repeat(40)
const OLD_HEAD = 'c'.repeat(40)
const COMMIT = 'd'.repeat(40)
const MERGED_AT = '2026-11-30T08:00:00Z'
const BEFORE = '2026-11-30T07:00:00Z'
const AFTER = '2026-11-30T09:00:00Z'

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

type Review = { user: string; type: string; state: string; commit: string; submitted: string | null }

interface Remote {
  commit?: string | null
  pulls?: Array<{ number: number; base: string; merged_at: string | null }>
  pull?: { author: string; head: string; mergeCommit: string; merged: boolean; mergedAt: string; base: string }
  files?: Record<string, string | undefined>
  /** Files that differ at one ref (a head, a merge commit, `main`) from {@link Remote.files}. */
  at?: Record<string, Record<string, string | undefined>>
  reviews?: Review[]
  /** Fails the reviews' second page. */
  reviewsFail?: boolean
}

/** `gh` answering what `--from-merge` asks, as `--jq` would print it (a list one value per line under `--paginate`); anything else fails. */
function fakeGh(remote: Remote, calls: string[][] = []): GhRunner {
  const ok = (value: unknown): GhResult => ({ ok: true, stdout: `${JSON.stringify(value)}\n` })
  const lines = (values: unknown[]): GhResult => ({ ok: true, stdout: values.map((value) => `${JSON.stringify(value)}\n`).join('') })
  return async (args) => {
    calls.push([...args])
    if (args[0] === 'repo') return { ok: true, stdout: 'https://github.com/acme/app acme/app main\n' }
    const path = args.at(-1) ?? ''
    if (path.startsWith('repos/acme/app/commits?')) return ok(remote.commit ?? null)
    if (path.startsWith('repos/acme/app/commits/') && path.includes('/pulls?')) return lines(remote.pulls ?? [])
    if (/^repos\/acme\/app\/pulls\/\d+$/u.test(path)) return remote.pull ? ok(remote.pull) : { ok: false, stderr: 'HTTP 404' }
    if (path.includes('/reviews?')) return remote.reviewsFail ? { ok: false, stderr: 'HTTP 502' } : lines(remote.reviews ?? [])
    const contents = /^repos\/acme\/app\/contents\/(.+)\?ref=(.+)$/u.exec(path)
    if (contents) {
      const file = decodeURIComponent(contents[1]!)
      const ref = decodeURIComponent(contents[2]!)
      const atRef = remote.at?.[ref]
      const text = atRef && file in atRef ? atRef[file] : remote.files?.[file]
      return text === undefined ? ok(null) : ok(Buffer.from(text).toString('base64'))
    }
    return { ok: false, stderr: `unexpected: ${args.join(' ')}` }
  }
}

/** What GitHub answers for a pull request that merged the proposal with an approving review of its last head. */
async function mergedRemote(plan: string, overrides: Partial<Remote> = {}): Promise<Remote> {
  return {
    commit: COMMIT,
    pulls: [{ number: 7, base: 'main', merged_at: MERGED_AT }],
    pull: { author: 'proposer', head: HEAD, mergeCommit: MERGE, merged: true, mergedAt: MERGED_AT, base: 'main' },
    files: { 'comments.plan.json': await readFile(plan, 'utf8'), 'comments.proposal.json': await readFile(planProposalPath(plan), 'utf8') },
    reviews: [{ user: 'reviewer', type: 'User', state: 'APPROVED', commit: HEAD, submitted: BEFORE }],
    ...overrides,
  }
}

async function standingOf(plan: string) {
  return readPlanApprovalStanding(plan, PlanSchema.parse(JSON.parse(await readFile(plan, 'utf8'))))
}

describe('plan:approve --propose (RFC 0040 §5)', () => {
  test('should write only the proposal, leaving the plan proposed and refused by the gated commands', async () => {
    const { plan, report } = await proposedApp('propose')

    expect(report.proposalFile).toBe('comments.proposal.json')
    expect(await Bun.file(planApprovalsPath(plan)).exists()).toBe(false)
    const proposal = (await readPlanProposal(plan)).value
    expect(proposal).toMatchObject({ proposalVersion: 1, hash: report.plan.hash, proposedAt: NOW().toISOString() })

    expect(await standingOf(plan)).toMatchObject({ state: 'proposed', hash: report.plan.hash })
    const parsed = PlanSchema.parse(JSON.parse(await readFile(plan, 'utf8')))
    await expect(requirePlanApproval(plan, parsed, 'nothing runs')).rejects.toThrow(`guren plan:approve ${plan} --from-merge`)
    expect(await Bun.file(planMergeApprovalPath(plan)).exists()).toBe(false)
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

    const proposal = (await readPlanProposal(plan)).value!
    expect(result.approval).toEqual({ hash: report.plan.hash, plan: 'comments.plan.json', proposal: planProposalDigest(proposal), repository: 'github.com/acme/app', pull: 7, mergeCommit: MERGE, approver: 'reviewer', approvedAt: NOW().toISOString() })
    expect(result.cacheFile).toBe('.guren/plans/comments.merge-approval.json')
    expect(await readFile(join(app, '.guren/plans/.gitignore'), 'utf8')).toContain('*.merge-approval.json')
    expect(formatPlanFromMerge(result)).toContain("by reviewer's review of pull request #7 in github.com/acme/app")

    const standing = await standingOf(plan)
    expect(standing).toMatchObject({ state: 'approved', hash: report.plan.hash, approval: { approvedBy: 'reviewer', merged: { repository: 'github.com/acme/app', pull: 7, mergeCommit: MERGE } } })
    expect(await Bun.file(planApprovalsPath(plan)).exists()).toBe(false)
  })

  test('should write nothing on a dry run', async () => {
    const { app, plan } = await proposedApp('merge-dry')
    const report = await planApproveFromMerge(plan, { appRoot: app, repositoryRoot: app, gh: fakeGh(await mergedRemote(plan)), now: NOW, dryRun: true })

    expect(formatPlanFromMerge(report)).toContain('Would approve')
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

  test('should refuse when the head, the merge or the tip of the branch carries another plan or proposal', async () => {
    const { app, plan } = await proposedApp('merge-mismatch')
    const remote = await mergedRemote(plan)
    const edited = JSON.stringify({ ...(JSON.parse(remote.files!['comments.plan.json']!) as Record<string, unknown>), title: 'Edited in review' })
    const reproposed = JSON.stringify({ ...(JSON.parse(remote.files!['comments.proposal.json']!) as Record<string, unknown>), acceptedWithoutBehaviour: ['column.comment.body'] })
    const cases: Array<[string, Record<string, string | undefined>, string]> = [
      [MERGE, { 'comments.plan.json': edited }, 'At the merge of #7'],
      [HEAD, { 'comments.plan.json': undefined }, 'At the head of #7'],
      [HEAD, { 'comments.proposal.json': reproposed }, 'At the head of #7'],
      ['main', { 'comments.plan.json': edited }, 'At the tip of main'],
    ]
    for (const [ref, files, where] of cases) {
      await expect(planApproveFromMerge(plan, { appRoot: app, repositoryRoot: app, gh: fakeGh({ ...remote, at: { [ref]: files } }) })).rejects.toThrow(where)
    }
  })

  test('should stop approving once the proposal or the plan path no longer matches the cached merge', async () => {
    const { app, plan } = await proposedApp('merge-tampered')
    await planApproveFromMerge(plan, { appRoot: app, repositoryRoot: app, gh: fakeGh(await mergedRemote(plan)), now: NOW })
    expect((await standingOf(plan))?.state).toBe('approved')

    const proposal = JSON.parse(await readFile(planProposalPath(plan), 'utf8')) as Record<string, unknown>
    await Bun.write(planProposalPath(plan), JSON.stringify({ ...proposal, acceptedWithoutBehaviour: ['column.comment.body'] }))
    expect((await standingOf(plan))?.state).toBe('proposed')
  })

  test('should keep a proposal already at the hash when --propose runs again, so a merge approval stands', async () => {
    const { app, plan } = await proposedApp('merge-repropose')
    await planApproveFromMerge(plan, { appRoot: app, repositoryRoot: app, gh: fakeGh(await mergedRemote(plan)), now: NOW })
    const before = await readFile(planProposalPath(plan), 'utf8')

    await planApproveFile(plan, { app: planAppState(), appRoot: app, now: () => new Date('2026-12-01T00:00:00.000Z'), propose: true })
    expect(await readFile(planProposalPath(plan), 'utf8')).toBe(before)
    expect((await standingOf(plan))?.state).toBe('approved')
  })

  test('should read a draft beside a proposal as having lost its baseline', async () => {
    const { plan } = await proposedApp('merge-baseline')
    const { baseline: _baseline, ...draft } = JSON.parse(await readFile(plan, 'utf8')) as Record<string, unknown>
    await Bun.write(plan, JSON.stringify(draft))

    expect(await readPlanApprovalStanding(plan, PlanDraftSchema.parse(draft))).toEqual({ state: 'baseline-removed', hash: null, approvals: 0, proposed: true })
  })

  test('should refuse a merge with no approving review by another person of the last head', async () => {
    const { app, plan } = await proposedApp('merge-reviews')
    const cases: Review[][] = [
      [],
      [{ user: 'proposer', type: 'User', state: 'APPROVED', commit: HEAD, submitted: BEFORE }],
      [{ user: 'reviewer', type: 'User', state: 'APPROVED', commit: OLD_HEAD, submitted: BEFORE }],
      [{ user: 'helper[bot]', type: 'Bot', state: 'APPROVED', commit: HEAD, submitted: BEFORE }],
      [{ user: 'reviewer', type: 'User', state: 'APPROVED', commit: HEAD, submitted: BEFORE }, { user: 'reviewer', type: 'User', state: 'CHANGES_REQUESTED', commit: HEAD, submitted: BEFORE }],
      [{ user: 'reviewer', type: 'User', state: 'APPROVED', commit: HEAD, submitted: AFTER }],
    ]
    for (const reviews of cases) {
      await expect(planApproveFromMerge(plan, { appRoot: app, repositoryRoot: app, gh: fakeGh(await mergedRemote(plan, { reviews })) })).rejects.toThrow('was merged with no approving review')
    }
    await expect(planApproveFromMerge(plan, { appRoot: app, repositoryRoot: app, gh: fakeGh(await mergedRemote(plan, { reviewsFail: true })) })).rejects.toThrow('could not be read in full')
    expect((await standingOf(plan))?.state).toBe('proposed')
  })
})

describe('approvingReviewer', () => {
  test('should keep each reviewer\'s latest decisive review, so a comment after an approval leaves it standing', () => {
    expect(approvingReviewer([
      { user: 'ada', type: 'User', state: 'APPROVED', commit: HEAD, submitted: BEFORE },
      { user: 'ada', type: 'User', state: 'COMMENTED', commit: HEAD, submitted: BEFORE },
    ], 'proposer', HEAD, MERGED_AT)).toBe('ada')
  })

  test('should take an approval that follows a request for changes', () => {
    expect(approvingReviewer([
      { user: 'ada', type: 'User', state: 'CHANGES_REQUESTED', commit: OLD_HEAD, submitted: BEFORE },
      { user: 'ada', type: 'User', state: 'APPROVED', commit: HEAD, submitted: BEFORE },
    ], 'proposer', HEAD, MERGED_AT)).toBe('ada')
  })

  test('should ignore a dismissed approval', () => {
    expect(approvingReviewer([
      { user: 'ada', type: 'User', state: 'APPROVED', commit: HEAD, submitted: BEFORE },
      { user: 'ada', type: 'User', state: 'DISMISSED', commit: HEAD, submitted: BEFORE },
    ], 'proposer', HEAD, MERGED_AT)).toBeUndefined()
  })

  test('should leave out a review submitted after the merge, so a later request for changes does not undo an approval', () => {
    expect(approvingReviewer([
      { user: 'ada', type: 'User', state: 'APPROVED', commit: HEAD, submitted: BEFORE },
      { user: 'ada', type: 'User', state: 'CHANGES_REQUESTED', commit: HEAD, submitted: AFTER },
    ], 'proposer', HEAD, MERGED_AT)).toBe('ada')
  })
})
