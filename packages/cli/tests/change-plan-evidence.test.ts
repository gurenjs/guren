import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { changeRecord, planEvidenceHolds, renderEvidenceMarkdown, unnamedTasks, writeChangeEvidence, type ChangeEvidence, type PlanEvidence } from '../src/change/evidence'
import { observedRedRunRecord } from '../src/plan-verify'
import { PlanSchema } from '../src/plan/schema'
import { planDigest, planStatePath } from '../src/plan/state'
import type { ChangeLaneReport } from '../src/change/lane'
import { judgePlan } from '../src/plan/status'
import { derivePlanTasks } from '../src/plan/tasks'
import { carriedRedRuns, overlayVerification } from '../src/plan/verification'
import { createTempRoot } from './helpers'
import { loadApprovedCommentsPlan, planAppState } from './plan-fixture'

const PLAN = 'docs/plans/comments/plan.json'

describe('unnamedTasks', () => {
  test('should look up each model a declared migration names, not the list as one id', async () => {
    const step = (id: string, elementIds: string[]) => ({ id, kind: 'data' as const, elementIds, generates: [], acceptanceIds: [], verify: [] })
    const derivation = {
      tasks: [
        { id: 'task/entity/model.bookmark', title: { kind: 'foundation' as const }, intentIds: [], dependsOn: [], steps: [step('task/entity/model.bookmark/data', ['model.bookmark', 'model.tag'])] },
        { id: 'task/entity/model.folder', title: { kind: 'foundation' as const }, intentIds: [], dependsOn: [], steps: [step('task/entity/model.folder/data', ['model.folder'])] },
      ],
      notes: [],
    }
    const declaring = (ids: string) => ({ facts: [{ code: 'migration', lane: 'low', files: ['drizzle/1/migration.sql'], message: '', declaredBy: `${PLAN}#${ids}` }] }) as unknown as ChangeLaneReport
    const unnamed = (ids: string): Promise<string[]> => unnamedTasks(derivation, ['task/entity/model.bookmark'], PLAN, declaring(ids), async () => undefined)

    expect(await unnamed('model.bookmark,model.tag')).toEqual([])
    expect(await unnamed('model.bookmark,model.folder')).toEqual(['model.folder declares migration'])
  })
})

const TASK = 'task/entity/model.comment'
const evidence = (overrides: Partial<PlanEvidence> = {}): PlanEvidence => evidence_(overrides)
const evidence_ = (overrides: Partial<PlanEvidence> = {}): PlanEvidence => ({
  file: PLAN,
  hash: 'h1',
  standing: 'open',
  tasks: [TASK],
  unnamed: [],
  steps: [{ id: `${TASK}/http`, outcome: 'verified', staleContext: false }],
  redRuns: [{ id: 'AC-comments-1', state: 'reproduced', commit: 'abc' }, { id: 'AC-comments-2', state: 'landed' }, { id: 'AC-comments-3', state: 'exempt' }],
  open: [],
  ...overrides,
})
const codes = (value: PlanEvidence): string[] => planEvidenceHolds(value).map((hold) => hold.code)

describe('planEvidenceHolds (RFC 0040 §4)', () => {
  test('should hold nothing for an approved plan whose steps verified with every red run seen and no element open', () => {
    expect(planEvidenceHolds(evidence())).toEqual([])
    // A waived element is a person's to read.
    expect(codes(evidence({ open: [{ id: 'policy.comment', state: 'waived' }] }))).toEqual(['plan-element-open'])
  })

  test('should hold each row of the table that is short', () => {
    expect(codes(evidence({ standing: 'unapproved' }))).toEqual(['plan-unapproved'])
    expect(codes(evidence({ steps: [{ id: `${TASK}/http`, outcome: 'blocked', staleContext: false }] }))).toEqual(['plan-step-unverified'])
    expect(codes(evidence({ steps: [{ id: `${TASK}/http`, outcome: 'verified', staleContext: true }] }))).toEqual(['plan-stale-context'])
    expect(codes(evidence({ redRuns: [{ id: 'AC-comments-1', state: 'passed-before', commit: 'abc' }] }))).toEqual(['plan-red-run-unobserved'])
    expect(codes(evidence({ redRuns: [{ id: 'AC-comments-1', state: 'unobserved', reason: 'no commit' }] }))).toEqual(['plan-red-run-unobserved'])
    expect(codes(evidence({ unavailable: 'its decision log did not read: x' }))).toEqual(['plan-evidence-unavailable'])
    expect(planEvidenceHolds(evidence({ standing: 'draft' }))[0]?.message).toBe(`${PLAN}: its standing is draft, not approved at its current hash`)
  })

  test('should hold a task the change touches without naming, whether or not it names another', () => {
    expect(codes(evidence({ tasks: [], steps: [], redRuns: [] }))).toEqual([])
    expect(codes(evidence({ tasks: [], steps: [], redRuns: [], unnamed: ['model.comment declares schema-changed'] }))).toEqual(['plan-tasks-unnamed'])
    expect(codes(evidence({ unnamed: ['tests/posts.test.ts carries [AC-posts-1]'] }))).toEqual(['plan-tasks-unnamed'])
    expect(codes(evidence({ tasks: [], steps: [], redRuns: [], unavailable: 'the plan does not read at the head' }))).toEqual(['plan-evidence-unavailable'])
  })

  test('should list each plan the change is under in the summary', () => {
    const summary = renderEvidenceMarkdown({
      schemaVersion: 1,
      gate: { cwd: '.', ok: true, changed: false, stages: [] },
      plans: { atHead: [], evidence: [evidence({ open: [{ id: 'policy.comment', state: 'waived' }] }), evidence({ file: 'docs/plans/other/plan.json', tasks: [] }), evidence({ file: 'docs/plans/posts/plan.json', tasks: [], unnamed: ['model.post declares schema-changed'] })], status: 'gathered' },
      browser: { configured: false, report: 'unavailable', cases: { passed: 0, failed: 0, skipped: 0, fixme: 0 }, uncovered: [], coverage: 'not-measured' },
      migrationImpact: 'none',
      holds: [],
      eligible: false,
      securityRecords: { unavailable: 'x', code: 'no-audit' },
    } as ChangeEvidence)
    expect(summary).toContain(`- \`${PLAN}\` (open): \`${TASK}\``)
    expect(summary).toContain(`  - \`${TASK}/http\`: verified`)
    expect(summary).toContain('  - red run of `AC-comments-1`: reproduced at abc')
    expect(summary).toContain('  - `policy.comment`: waived')
    expect(summary).not.toContain('docs/plans/other/plan.json')
    expect(summary).toContain('- `docs/plans/posts/plan.json` (open): no task named')
    expect(summary).toContain('  - not named: model.post declares schema-changed')
  })
})

describe('the record of plan and browser evidence', () => {
  const evidenceWith = (fields: Record<string, unknown>) => ({
    schemaVersion: 1,
    gate: { cwd: '.', ok: true, changed: false, stages: [] },
    plans: { atHead: [], evidence: [], status: 'gathered' },
    browser: { configured: false, report: 'unavailable', cases: { passed: 0, failed: 0, skipped: 0, fixme: 0 }, uncovered: [], coverage: 'not-measured' },
    migrationImpact: 'none',
    holds: [],
    eligible: false,
    securityRecords: { unavailable: 'x', code: 'no-audit' },
    ...fields,
  }) as unknown as ChangeEvidence

  test('should keep ids, states and counts of the plans the change touches, and no reason', async () => {
    const touched = evidence_({ redRuns: [{ id: 'AC-comments-1', state: 'unobserved', commit: 'abc', reason: 'its test does not pass at the head' }], open: [{ id: 'policy.comment', state: 'waived' }], unnamed: ['tests/posts.test.ts carries [AC-posts-1]'], unavailable: 'its decision log did not read: x' })
    const untouched = evidence_({ file: 'docs/plans/drafts/plan.json', tasks: [], steps: [], redRuns: [] })
    const record = await changeRecord(process.cwd(), 'a', 'b', evidenceWith({ plans: { atHead: [], evidence: [touched, untouched], status: 'gathered' } }), false)

    expect(record.plans).toEqual({
      status: 'gathered',
      evidence: [{
        file: PLAN,
        hash: 'h1',
        standing: 'open',
        tasks: [TASK],
        steps: [{ id: `${TASK}/http`, outcome: 'verified', staleContext: false }],
        redRuns: [{ id: 'AC-comments-1', state: 'unobserved', commit: 'abc' }],
        open: [{ id: 'policy.comment', state: 'waived' }],
        unnamed: 1,
        unavailable: true,
      }],
      untouched: 1,
    })
  })

  test('should list every plan not closed as unavailable when nothing was gathered', async () => {
    const atHead = [{ file: PLAN, hash: 'h1', standing: 'open' }, { file: 'docs/plans/old/plan.json', hash: 'h2', standing: 'closed' }]
    const record = await changeRecord(process.cwd(), 'a', 'b', evidenceWith({ plans: { atHead, evidence: [], status: 'not-gathered' } }), false)
    expect(record.plans).toEqual({ status: 'not-gathered', evidence: [{ file: PLAN, hash: 'h1', standing: 'open', tasks: [], steps: [], redRuns: [], open: [], unnamed: 0, unavailable: true }], untouched: 0 })
  })

  test('should count behaviour failures by the runner\'s codes, any other text as UNKNOWN, and say what coverage was judged', async () => {
    const browser = {
      configured: true,
      report: 'read',
      cases: { passed: 3, failed: 2, skipped: 0, fixme: 1 },
      uncovered: ['posts'],
      coverage: 'measured',
      behaviours: { report: 'read', failures: [{ title: 'comments > AC-comments-2 refuses an empty body', codes: ['REPLAY_STALE'] }, { title: 'x', codes: ['REPLAY_STALE', 'Customer lookup failed for alice@example.com'] }] },
    }
    const record = await changeRecord(process.cwd(), 'a', 'b', evidenceWith({ browser }), false)
    expect(record.browser).toEqual({ configured: true, report: 'read', cases: browser.cases, coverage: { status: 'measured', uncovered: 1 }, behaviours: { report: 'read', failures: { REPLAY_STALE: 2, UNKNOWN: 1 } } })
    expect(JSON.stringify(record)).not.toContain('alice@example.com')
    expect(JSON.stringify(record)).not.toContain('refuses an empty body')
  })

  test('should write a record that parses whatever its strings look like, a secret in them redacted', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'guren-record-'))
    try {
      const plan = evidence_({ file: 'docs/plans/PASSWORD=foo"bar/plan.json' })
      const evidence = evidenceWith({ plans: { atHead: [], evidence: [plan], status: 'gathered' } })
      await writeChangeEvidence(dir, dir, evidence, await changeRecord(dir, 'a', 'b', evidence, false))
      const record = JSON.parse(await readFile(join(dir, 'record.json'), 'utf8')) as { plans: { evidence: Array<{ file: string }> } }
      expect(record.plans.evidence[0]!.file).toBe('docs/plans/PASSWORD=[redacted]"bar/plan.json')
      expect(() => JSON.parse(readFileSync(join(dir, 'evidence.json'), 'utf8'))).not.toThrow()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('a fresh-clone plan:verify', () => {
  let root: string
  const plan = PlanSchema.parse(loadApprovedCommentsPlan())

  beforeAll(async () => {
    root = await createTempRoot('guren-plan-evidence-')
  })

  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  test('should carry the red runs a change showed as seen failing before, at the shape the plan states', () => {
    const record = observedRedRunRecord(plan, ['AC-comments-1', 'AC-nobody-1'], planDigest(plan), '2026-11-29T00:00:00.000Z')
    expect(record.acceptance.map((entry) => entry.id)).toEqual(['AC-comments-1'])
    expect([...carriedRedRuns([record], plan, ['AC-comments-1', 'AC-comments-2']).keys()]).toEqual(['AC-comments-1'])
  })

  test('should lay its own records over the status, never the checkout state file', async () => {
    const app = join(root, 'app')
    const planPath = join(app, PLAN)
    await mkdir(dirname(planPath), { recursive: true })
    await writeFile(planPath, JSON.stringify(loadApprovedCommentsPlan()), 'utf8')
    const state = planStatePath(app, 'comments')
    await mkdir(dirname(state), { recursive: true })
    await writeFile(state, '{ not json', 'utf8')
    const status = judgePlan(plan, planAppState())
    const derivation = derivePlanTasks(plan)

    expect((await overlayVerification(app, planPath, plan, status, derivation, { approval: undefined })).verification.unreadable).toBeDefined()
    expect((await overlayVerification(app, planPath, plan, status, derivation, { approval: undefined, records: {} })).verification.unreadable).toBeUndefined()
  })
})
