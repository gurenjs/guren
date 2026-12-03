import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

import { collectChangeEvidence, planEvidenceHolds } from '../src/change/evidence'
import { judgeChangeLane, type ChangeLaneReport } from '../src/change/lane'
import { mergeApprovalReader, type MergeApprovalReader } from '../src/change/merge-approvals'
import { openChange, resolveChange } from '../src/change/resolve'
import type { GhResult, GhRunner } from '../src/github-cli'
import { planApproveFile } from '../src/plan-approve'
import { readPlanApprovalStanding, requirePlanApproval, withPlanMergeReadings, type PlanMergeReading } from '../src/plan/approvals'
import { readOpenPlan } from '../src/plan/open-plan'
import { planProposalDigest, planProposalPath, readPlanProposal } from '../src/plan/proposal'
import { PlanSchema } from '../src/plan/schema'
import { createTempRoot, writeWorkspaceFiles } from './helpers'
import { loadCommentsPlan, PLAN_APP_FILES, planAppState } from './plan-fixture'

let ROOT: string
const NOW = () => new Date('2026-12-01T09:00:00.000Z')
const MERGE = 'a'.repeat(40)
const HEAD = 'b'.repeat(40)
const COMMIT = 'd'.repeat(40)
const MERGED_AT = '2026-12-01T08:00:00Z'
const BEFORE = '2026-12-01T07:00:00Z'

beforeAll(async () => {
  ROOT = await createTempRoot('guren-change-merge-approvals-')
})

afterAll(async () => {
  await rm(ROOT, { recursive: true, force: true })
})

// A commit's SHA covers its dates, and the plan hash covers the stamped `rev`: two repositories committed a second apart would hash apart.
const COMMIT_DATES = { GIT_AUTHOR_DATE: NOW().toISOString(), GIT_COMMITTER_DATE: NOW().toISOString() }

function git(dir: string, ...args: string[]): string {
  const result = Bun.spawnSync(['git', '-c', 'user.name=Proposer', '-c', 'user.email=proposer@example.com', ...args], { cwd: dir, env: { ...process.env, ...COMMIT_DATES }, stdout: 'pipe', stderr: 'pipe' })
  if (result.exitCode !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr.toString()}`)
  return result.stdout.toString().trim()
}

/** A repository whose head commits the comments plan as `plan:approve --propose` leaves it, and the commit before; the app sits at `below` in it. */
async function proposedRepo(name: string, below = '') {
  const repo = join(ROOT, name)
  const app = join(repo, below)
  await writeWorkspaceFiles(app, { ...PLAN_APP_FILES, 'package.json': '{}', 'comments.plan.json': JSON.stringify({ ...loadCommentsPlan(), questions: [] }) })
  git(repo, 'init', '-q', '--initial-branch=main')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'init')
  const base = git(app, 'rev-parse', 'HEAD')
  const plan = join(app, 'comments.plan.json')
  const report = await planApproveFile(plan, { app: planAppState(), appRoot: app, now: NOW, propose: true })
  git(app, 'add', '-A')
  git(app, 'commit', '-q', '-m', 'propose')
  const proposal = (await readPlanProposal(plan)).value!
  return { app, plan, base, head: git(app, 'rev-parse', 'HEAD'), hash: report.plan.hash, digest: planProposalDigest(proposal) }
}

type Review = { user: string; type: string; state: string; commit: string; submitted: string | null }

/** `gh` answering the questions `confirmPlanMerge()` asks for pull request #7, as `--jq` would print them. */
function fakeGh(files: Record<string, string>, options: { reviews?: Review[]; noRepository?: boolean } = {}): GhRunner {
  const ok = (value: unknown): GhResult => ({ ok: true, stdout: `${JSON.stringify(value)}\n` })
  const lines = (values: unknown[]): GhResult => ({ ok: true, stdout: values.map((value) => `${JSON.stringify(value)}\n`).join('') })
  return async (args) => {
    if (args[0] === 'repo') return options.noRepository ? { ok: false, stderr: 'not logged in' } : { ok: true, stdout: 'https://github.com/acme/app acme/app main\n' }
    const path = args.at(-1) ?? ''
    if (path.startsWith('repos/acme/app/commits?')) return ok(COMMIT)
    if (path.startsWith('repos/acme/app/commits/') && path.includes('/pulls?')) return lines([{ number: 7, base: 'main', merged_at: MERGED_AT }])
    if (path === 'repos/acme/app/pulls/7') return ok({ author: 'proposer', head: HEAD, mergeCommit: MERGE, merged: true, mergedAt: MERGED_AT, base: 'main' })
    if (path.includes('/reviews?')) return lines(options.reviews ?? [{ user: 'reviewer', type: 'User', state: 'APPROVED', commit: HEAD, submitted: BEFORE }])
    const contents = /^repos\/acme\/app\/contents\/(.+)\?ref=.+$/u.exec(path)
    if (contents) {
      const text = files[decodeURIComponent(contents[1]!)]
      return text === undefined ? ok(null) : ok(Buffer.from(text).toString('base64'))
    }
    return { ok: false, stderr: `unexpected: ${args.join(' ')}` }
  }
}

async function remoteFiles(plan: string): Promise<Record<string, string>> {
  return { 'comments.plan.json': await readFile(plan, 'utf8'), 'comments.proposal.json': await readFile(planProposalPath(plan), 'utf8') }
}

async function laneOf(cwd: string, base: string, head: string, mergeApprovals?: MergeApprovalReader): Promise<ChangeLaneReport> {
  const change = await resolveChange(cwd, base, head)
  const { reader, dispose } = openChange(cwd, change)
  try {
    return await judgeChangeLane(change, reader, mergeApprovals ? { mergeApprovals } : {})
  } finally {
    await dispose()
  }
}

describe('mergeApprovalReader (RFC 0040 §5)', () => {
  test('should read a merged, reviewed proposal as approved by that merge, writing nothing', async () => {
    const { app, plan, hash, digest } = await proposedRepo('reader-approved')
    const read = mergeApprovalReader(app, fakeGh(await remoteFiles(plan)))

    expect(await read({ plan: 'comments.plan.json', files: { plan: 'comments.plan.json', proposal: 'comments.proposal.json' }, hash, digest })).toEqual({
      approved: { hash, plan: 'comments.plan.json', proposal: digest, repository: 'github.com/acme/app', pull: 7, mergeCommit: MERGE, approver: 'reviewer', approvedAt: MERGED_AT },
    })
    expect(await Bun.file(join(app, '.guren/plans/comments.merge-approval.json')).exists()).toBe(false)
  })

  test('should refuse a merge no other person approved, with the reason the plan stays proposed', async () => {
    const { app, plan, hash, digest } = await proposedRepo('reader-unreviewed')
    const read = mergeApprovalReader(app, fakeGh(await remoteFiles(plan), { reviews: [] }))

    const reading = await read({ plan: 'comments.plan.json', files: { plan: 'comments.plan.json', proposal: 'comments.proposal.json' }, hash, digest })
    expect('refused' in reading && reading.refused).toContain('no approving review of its last head')
  })

  test('should refuse when gh cannot name the repository', async () => {
    const { app, plan, hash, digest } = await proposedRepo('reader-no-gh')
    const read = mergeApprovalReader(app, fakeGh(await remoteFiles(plan), { noRepository: true }))

    const reading = await read({ plan: 'comments.plan.json', files: { plan: 'comments.plan.json', proposal: 'comments.proposal.json' }, hash, digest })
    expect('refused' in reading && reading.refused).toContain('gh could not name the repository')
  })

  test('should refuse, not throw, when gh itself throws on the repository', async () => {
    const { app, hash, digest } = await proposedRepo('reader-gh-throws')
    const read = mergeApprovalReader(app, async () => {
      throw new Error('spawn gh ENOENT')
    })

    const reading = await read({ plan: 'comments.plan.json', files: { plan: 'comments.plan.json', proposal: 'comments.proposal.json' }, hash, digest })
    expect('refused' in reading && reading.refused).toContain('gh could not name the repository')
  })

  test('should say the history could not be read when GitHub fails, rather than that the proposal is not merged', async () => {
    const { app, plan, hash, digest } = await proposedRepo('reader-rate-limited')
    const gh = fakeGh(await remoteFiles(plan))
    const read = mergeApprovalReader(app, async (args, cwd) => ((args.at(-1) ?? '').startsWith('repos/acme/app/commits?') ? { ok: false, stderr: 'HTTP 403: API rate limit exceeded' } : gh(args, cwd)))

    const reading = await read({ plan: 'comments.plan.json', files: { plan: 'comments.plan.json', proposal: 'comments.proposal.json' }, hash, digest })
    expect('refused' in reading && reading.refused).toContain('could not be read, so the proposal stays proposed: HTTP 403: API rate limit exceeded')
  })
})

describe('merge readings for one run', () => {
  test('should approve a proposed plan inside the run with a reading bound to its hash, path and proposal, and nothing else', async () => {
    const { app, plan, hash, digest } = await proposedRepo('standing')
    const parsed = PlanSchema.parse(JSON.parse(await readFile(plan, 'utf8')))
    const reading: PlanMergeReading = { hash, plan: 'comments.plan.json', proposal: digest, repository: 'github.com/acme/app', pull: 7, mergeCommit: MERGE, approver: 'reviewer', approvedAt: MERGED_AT }
    const stateWith = (readings: PlanMergeReading[]) => withPlanMergeReadings(app, readings, async () => (await readPlanApprovalStanding(plan, parsed))?.state)

    expect(await withPlanMergeReadings(app, [reading], () => readPlanApprovalStanding(plan, parsed))).toMatchObject({ state: 'approved', hash, approval: { approvedBy: 'reviewer', merged: { pull: 7, mergeCommit: MERGE } } })
    expect(await stateWith([{ ...reading, proposal: 'e'.repeat(64) }])).toBe('proposed')
    expect(await stateWith([{ ...reading, plan: 'other.plan.json' }])).toBe('proposed')
    expect(await stateWith([{ ...reading, hash: 'f'.repeat(64) }])).toBe('proposed')
    expect((await readPlanApprovalStanding(plan, parsed))?.state).toBe('proposed')
  })

  test('should bind a reading to the app root it was read for, so the same plan in another app stays proposed', async () => {
    const one = await proposedRepo('root-one')
    const other = await proposedRepo('root-other')
    const parsed = PlanSchema.parse(JSON.parse(await readFile(other.plan, 'utf8')))
    const reading: PlanMergeReading = { hash: one.hash, plan: 'comments.plan.json', proposal: one.digest, repository: 'github.com/acme/app', pull: 7, mergeCommit: MERGE, approver: 'reviewer', approvedAt: MERGED_AT }

    expect([other.hash, other.digest]).toEqual([one.hash, one.digest])
    expect((await withPlanMergeReadings(one.app, [reading], () => readPlanApprovalStanding(other.plan, parsed)))?.state).toBe('proposed')
    expect((await withPlanMergeReadings(other.app, [reading], () => readPlanApprovalStanding(other.plan, parsed)))?.state).toBe('approved')
  })

  test("should reach the readers change:evidence runs: plan:verify's gate and the open plans the check reads", async () => {
    const { app, plan, hash, digest } = await proposedRepo('readers')
    const parsed = PlanSchema.parse(JSON.parse(await readFile(plan, 'utf8')))
    const reading: PlanMergeReading = { hash, plan: 'comments.plan.json', proposal: digest, repository: 'github.com/acme/app', pull: 7, mergeCommit: MERGE, approver: 'reviewer', approvedAt: MERGED_AT }

    expect(await withPlanMergeReadings(app, [reading], () => requirePlanApproval(plan, parsed, 'nothing runs'))).toMatchObject({ state: 'approved' })
    expect((await withPlanMergeReadings(app, [reading], () => readOpenPlan(app, plan))).kind).toBe('open')
    expect((await readOpenPlan(app, plan)).kind).toBe('skipped')
  })
})

describe('change:lane and a plan approved by merge', () => {
  test('should list the plan as open when GitHub says a merge approved it', async () => {
    const { app, base, head, hash, digest } = await proposedRepo('lane-approved')
    const asked: unknown[] = []
    const reading: PlanMergeReading = { hash, plan: 'comments.plan.json', proposal: digest, repository: 'github.com/acme/app', pull: 7, mergeCommit: MERGE, approver: 'reviewer', approvedAt: MERGED_AT }
    const report = await laneOf(app, base, head, async (query) => {
      asked.push(query)
      return { approved: reading }
    })

    expect(asked).toEqual([{ plan: 'comments.plan.json', files: { plan: 'comments.plan.json', proposal: 'comments.proposal.json' }, hash, digest }])
    expect(report.plans).toEqual([{ file: 'comments.plan.json', hash, standing: 'open', mergeApproval: reading }])
  })

  test('should keep the plan proposed, with the reason, when GitHub refuses the merge', async () => {
    const { app, base, head, hash } = await proposedRepo('lane-refused')
    const report = await laneOf(app, base, head, async () => ({ refused: 'no approving review' }))

    expect(report.plans).toEqual([{ file: 'comments.plan.json', hash, standing: 'proposed', mergeRefusal: 'no approving review' }])
  })

  test('should ask GitHub for the paths from the repository root when the app sits below it', async () => {
    const { app, base, head, hash, digest } = await proposedRepo('lane-below', 'apps/web')
    const asked: unknown[] = []
    await laneOf(app, base, head, async (query) => {
      asked.push(query)
      return { refused: 'not asked for real' }
    })

    expect(asked).toEqual([{ plan: 'comments.plan.json', files: { plan: 'apps/web/comments.plan.json', proposal: 'apps/web/comments.proposal.json' }, hash, digest }])
  })

  test('should read a proposed plan closed at its hash as closed without asking GitHub', async () => {
    const { app, hash } = await proposedRepo('lane-closed')
    const base = git(app, 'rev-parse', 'HEAD')
    await writeWorkspaceFiles(app, { 'docs/plans/comments.md': `---\ntype: plan\nclosed: true\nplan_hash: ${hash}\n---\n\n# Comments\n` })
    git(app, 'add', '-A')
    git(app, 'commit', '-q', '-m', 'close')
    const asked: unknown[] = []
    const report = await laneOf(app, base, git(app, 'rev-parse', 'HEAD'), async (query) => {
      asked.push(query)
      return { refused: 'asked' }
    })

    expect(asked).toEqual([])
    expect(report.plans).toEqual([{ file: 'comments.plan.json', hash, standing: 'closed' }])
  })

  test('should keep the plan proposed and ask nothing without a reader, as git alone reads it', async () => {
    const { app, base, head, hash } = await proposedRepo('lane-git-only')

    expect((await laneOf(app, base, head)).plans).toEqual([{ file: 'comments.plan.json', hash, standing: 'proposed' }])
  })
})

describe('change:evidence and a plan approved by merge', () => {
  test('should ask GitHub before the gate, so the gate reads the plan as approved, and ask once for the gate and the lane', async () => {
    const { app, plan, base, head, hash, digest } = await proposedRepo('evidence-gate')
    const parsed = PlanSchema.parse(JSON.parse(await readFile(plan, 'utf8')))
    const reading: PlanMergeReading = { hash, plan: 'comments.plan.json', proposal: digest, repository: 'github.com/acme/app', pull: 7, mergeCommit: MERGE, approver: 'reviewer', approvedAt: MERGED_AT }
    const asked: unknown[] = []
    let atGate: string | undefined
    const evidence = await collectChangeEvidence({
      cwd: app, base, head, audit: false, deps: false,
      gate: async (cwd) => {
        atGate = (await readPlanApprovalStanding(plan, parsed))?.state
        return { cwd, ok: true, changed: false, stages: [] }
      },
      mergeApprovalReader: async (query) => {
        asked.push(query)
        return { approved: reading }
      },
    })

    expect(atGate).toBe('approved')
    expect(asked).toHaveLength(1)
    expect(evidence.plans.atHead).toEqual([{ file: 'comments.plan.json', hash, standing: 'open', mergeApproval: reading }])
  })

  test('should ask GitHub nothing under --no-merge-approvals, leaving the gate to read the plan as proposed', async () => {
    const { app, plan, base, head } = await proposedRepo('evidence-no-merge')
    const parsed = PlanSchema.parse(JSON.parse(await readFile(plan, 'utf8')))
    let atGate: string | undefined
    await collectChangeEvidence({
      cwd: app, base, head, audit: false, deps: false, mergeApprovals: false,
      gate: async (cwd) => {
        atGate = (await readPlanApprovalStanding(plan, parsed))?.state
        return { cwd, ok: true, changed: false, stages: [] }
      },
      mergeApprovalReader: async () => {
        throw new Error('asked')
      },
    })

    expect(atGate).toBe('proposed')
  })

  test('should say why a proposed plan the change implements stays proposed', () => {
    const holds = planEvidenceHolds({ file: 'comments.plan.json', hash: 'h', standing: 'proposed', tasks: ['task/entity/model.comment'], unnamed: [], steps: [], redRuns: [], open: [], mergeRefusal: 'no approving review' })

    expect(holds.map((hold) => [hold.code, hold.message])).toEqual([['plan-unapproved', 'comments.plan.json: its standing is proposed, not approved at its current hash: no approving review']])
  })
})
