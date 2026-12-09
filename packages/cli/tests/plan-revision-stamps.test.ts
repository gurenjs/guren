import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { CliError } from '../src/cli-error'
import { planApproveFile } from '../src/plan-approve'
import { parsePlanDocument } from '../src/plan-render'
import { formatPlanRevise, planReviseFile } from '../src/plan-revise'
import type { PlanAppState } from '../src/plan/app-state'
import { judgeFreshness, revisionStampsNeeded, takeRevisionStamps } from '../src/plan/freshness'
import { planHash } from '../src/plan/identity'
import { writePlanProposal } from '../src/plan/proposal'
import { applyRevision, createPlanRevision } from '../src/plan/revision'
import { PlanSchema, type Plan } from '../src/plan/schema'
import { settleBuiltFindings, validatePlan } from '../src/plan/validate'
import type { CapturedExec } from '../src/subprocess'
import { writeWorkspaceFiles } from './helpers'
import { approvePlanFile, approvedAgainst, loadCommentsPlan, planAppState } from './plan-fixture'

// RFC 0040 §5: a revision of a proposed plan stamps what it adds or renames beside the baseline.
const DRAFT = { ...loadCommentsPlan(), planVersion: 5, screens: 'first' }
const DOCUMENT = approvedAgainst(DRAFT)
const PARENT = parsePlanDocument(DOCUMENT) as Plan
const NOW = '2026-12-09T10:00:00.000Z'
const RENAMED_IDS = ['validator.comment', 'route.comments.destroy']

/** The application once the renamed validator and route are built. */
const BUILT: PlanAppState = planAppState({
  validators: ['CommentBodySchema'],
  routes: [
    { name: 'posts.index', method: 'GET', path: '/posts' },
    { name: 'posts.show', method: 'GET', path: '/posts/:id' },
    { name: 'comments.remove', method: 'DELETE', path: '/comments/:id' },
  ],
})

const neverRead = async (): Promise<PlanAppState> => {
  throw new Error('the application was read')
}

let ROOT: string

beforeAll(async () => {
  ROOT = await mkdtemp(join(tmpdir(), 'guren-plan-revision-stamps-'))
})

afterAll(async () => {
  await rm(ROOT, { recursive: true, force: true })
})

/** `document` with the added route and validator named otherwise, as a walk of the screens might ask. */
function renamedOnTheWalk(document: Record<string, unknown>): Record<string, unknown> {
  const copy = structuredClone(document) as { routes: Array<{ name: string }>; validators: Array<{ name: string }> }
  copy.routes[1]!.name = 'comments.remove'
  copy.validators[0]!.name = 'CommentBodySchema'
  return copy
}

async function createApp(name: string, { propose = true }: { propose?: boolean } = {}): Promise<{ app: string; plan: string }> {
  const app = join(ROOT, name)
  await writeWorkspaceFiles(app, {
    'package.json': JSON.stringify({ name, type: 'module' }),
    'comments.plan.json': JSON.stringify(DOCUMENT),
    'edited.json': JSON.stringify(renamedOnTheWalk(DOCUMENT)),
  })
  const plan = join(app, 'comments.plan.json')
  if (propose) await writePlanProposal(plan, { hash: planHash(PlanSchema.parse(DOCUMENT)), proposedAt: NOW })
  return { app, plan }
}

async function readJson(path: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
}

describe('revisionStampsNeeded', () => {
  test('should name the added elements a revision names otherwise, and nothing it leaves as it was', () => {
    const result = parsePlanDocument(renamedOnTheWalk(DOCUMENT))

    expect(revisionStampsNeeded(PARENT, result)).toEqual(RENAMED_IDS)
    expect(revisionStampsNeeded(PARENT, PARENT)).toEqual([])
  })

  test('should name an altered model whose table the revision renames, since the table target brings the name in', () => {
    const copy = structuredClone(DOCUMENT) as { models: Array<{ table: string; tableRenamedFrom?: string }> }
    copy.models[0]!.table = 'articles'
    copy.models[0]!.tableRenamedFrom = 'posts'
    const result = parsePlanDocument(copy)

    expect(revisionStampsNeeded(PARENT, result)).toEqual(['model.post'])
    expect(Object.keys(takeRevisionStamps(PARENT, {}, result, planAppState()).stamps)).toEqual(['model.post'])
  })
})

describe('takeRevisionStamps', () => {
  test('should stamp an element while the application reads as the plan starts it', () => {
    const result = parsePlanDocument(renamedOnTheWalk(DOCUMENT))

    const taken = takeRevisionStamps(PARENT, {}, result, planAppState())

    expect(Object.keys(taken.stamps)).toEqual(RENAMED_IDS)
    expect(taken.refused).toEqual([])
  })

  test('should refuse an element already built, since its stamp would settle the collision it is', () => {
    const result = parsePlanDocument(renamedOnTheWalk(DOCUMENT))

    const taken = takeRevisionStamps(PARENT, {}, result, BUILT)

    expect(taken.stamps).toEqual({})
    expect(taken.refused.map((entry) => entry.id)).toEqual(RENAMED_IDS)
  })

  test('should keep a stamp while the element is named as the parent named it, and drop it once renamed again', () => {
    const result = parsePlanDocument(renamedOnTheWalk(DOCUMENT))
    const again = structuredClone(renamedOnTheWalk(DOCUMENT)) as { routes: Array<{ name: string }> }
    again.routes[1]!.name = 'comments.delete'

    expect(takeRevisionStamps(result, { 'route.comments.destroy': 'hash' }, result).stamps).toEqual({ 'route.comments.destroy': 'hash' })
    expect(takeRevisionStamps(result, { 'route.comments.destroy': 'hash' }, parsePlanDocument(again)).stamps).toEqual({})
  })
})

describe('judgeFreshness with stamps', () => {
  test('should read a stamp ahead of the baseline, so a renamed element once built reads as built', () => {
    const result = parsePlanDocument(renamedOnTheWalk(DOCUMENT)) as Plan
    const stamped = { ...result, stamps: takeRevisionStamps(PARENT, {}, result, planAppState()).stamps }

    const elements = judgeFreshness(stamped, BUILT).elements.filter((element) => RENAMED_IDS.includes(element.id))

    expect(elements.map((element) => [element.verdict, element.basis])).toEqual([
      ['fresh', 'built'],
      ['fresh', 'built'],
    ])
    // Without them the baseline names the parent's names, so building reads as the plan's end and not as its own work.
    expect(judgeFreshness(result, BUILT).elements.filter((element) => RENAMED_IDS.includes(element.id)).map((element) => element.basis)).toEqual(['end', 'end'])
  })
})

describe('the revision record', () => {
  test('should carry the stamps it leaves, so a replay reaches its result', () => {
    const created = createPlanRevision(PARENT, { ops: [{ op: 'remove', id: 'Q-delete', reason: 'answered' }] }, { stamps: { 'validator.comment': 'h' } })
    if (!created.ok) throw new Error(JSON.stringify(created.rejections))

    expect(created.revision.stamps).toEqual({ 'validator.comment': 'h' })
    expect(created.plan.planVersion).toBe(6)
    const replay = applyRevision(PARENT, created.revision)
    expect(replay.ok && replay.hash).toBe(created.revision.result)
  })

  test('should refuse stamps on a draft, which has no baseline beside them', () => {
    const created = createPlanRevision(parsePlanDocument(DRAFT), { ops: [{ op: 'remove', id: 'route.comments.destroy', reason: 'r' }] }, { stamps: { 'validator.comment': 'h' } })

    expect(created.ok).toBe(false)
  })
})

describe('plan:revise on a proposed parent (RFC 0040 §5)', () => {
  test('should stamp what the revision renames, record the stamps and say to propose again', async () => {
    const { app, plan } = await createApp('stamp')

    const report = await planReviseFile(plan, { edited: 'edited.json', message: 'renamed on the walk', cwd: app, appState: async () => planAppState() })
    const written = await readJson(plan)
    const records = join(app, 'comments.revisions')
    const record = await readJson(join(records, (await readdir(records))[0]!))

    expect(report.proposed).toBe(true)
    expect(report.stamped).toEqual(RENAMED_IDS)
    expect(written.planVersion).toBe(6)
    expect(Object.keys(written.stamps as object)).toEqual(RENAMED_IDS)
    expect(record.stamps).toEqual(written.stamps)
    expect(written.baseline).toEqual(DOCUMENT.baseline)
    const text = formatPlanRevise(report, 'comments.plan.json')
    expect(text).toContain('Stamped beside the baseline, as the application reads before they are built: validator.comment, route.comments.destroy')
    expect(text).toContain('Next: guren plan:approve comments.plan.json --propose.')
  })

  test('should let the approval settle the stamped elements as built once they exist', async () => {
    const { app, plan } = await createApp('settle')
    await planReviseFile(plan, { edited: 'edited.json', message: 'renamed on the walk', cwd: app, appState: async () => planAppState() })
    const revised = parsePlanDocument(await readJson(plan))
    const unstamped = parsePlanDocument({ ...(await readJson(plan)), stamps: undefined })
    const failing = (subject: typeof revised): string[] =>
      settleBuiltFindings(subject, BUILT, validatePlan(subject, BUILT)).checks.filter((check) => check.status === 'fail').map((check) => check.elementId ?? '')

    expect(failing(revised)).toEqual([])
    expect([...new Set(failing(unstamped))]).toEqual(RENAMED_IDS)
  })

  test('should propose the revised plan again at its hash once built', async () => {
    const { app, plan } = await createApp('propose')
    const answered = { ...renamedOnTheWalk(DOCUMENT), questions: [] }
    await writeFile(join(app, 'edited.json'), JSON.stringify(answered))
    await planReviseFile(plan, { edited: 'edited.json', message: 'renamed on the walk', cwd: app, appState: async () => planAppState() })
    const exec: CapturedExec = async () => ({ exitCode: 0, stdout: 'abc123\n', stderr: '' })

    const report = await planApproveFile(plan, { app: BUILT, appRoot: app, propose: true, exec })

    expect(report.proposalFile).toBe('comments.proposal.json')
    expect(report.builtByPlan).toEqual(RENAMED_IDS)
  })

  test('should refuse, writing nothing, an element already built', async () => {
    const { app, plan } = await createApp('late')
    const before = await readFile(plan, 'utf8')

    const revising = planReviseFile(plan, { edited: 'edited.json', message: 'after building', cwd: app, appState: async () => BUILT })

    await expect(revising).rejects.toThrow(CliError)
    await expect(revising).rejects.toThrow('route.comments.destroy: the application does not read as the plan starts it')
    expect(await readFile(plan, 'utf8')).toBe(before)
  })

  test('should keep the stamps through a later revision that renames nothing, without reading the application', async () => {
    const { app, plan } = await createApp('again')
    await planReviseFile(plan, { edited: 'edited.json', message: 'renamed on the walk', cwd: app, appState: async () => planAppState() })
    const first = await readJson(plan)
    await writePlanProposal(plan, { hash: planHash(PlanSchema.parse(first)), proposedAt: NOW })
    await writeFile(join(app, 'again.json'), JSON.stringify({ ...first, summary: 'Changed on the walk.' }))

    const report = await planReviseFile(plan, { edited: 'again.json', message: 'summary', cwd: app, appState: neverRead })

    expect(report.stamped).toBeUndefined()
    expect((await readJson(plan)).stamps).toEqual(first.stamps)
  })

  test('should stamp a second rename before the plan is proposed again, as the revisions still start from the proposal', async () => {
    const { app, plan } = await createApp('chain')
    await planReviseFile(plan, { edited: 'edited.json', message: 'renamed on the walk', cwd: app, appState: async () => planAppState() })
    const first = await readJson(plan)
    const again = structuredClone(first) as { routes: Array<{ name: string }> }
    again.routes[1]!.name = 'comments.delete'
    await writeFile(join(app, 'again.json'), JSON.stringify(again))

    const report = await planReviseFile(plan, { edited: 'again.json', message: 'renamed again', cwd: app, appState: async () => planAppState() })
    const stamps = (await readJson(plan)).stamps as Record<string, string>

    expect(report.proposed).toBe(true)
    expect(report.stamped).toEqual(['route.comments.destroy'])
    expect(Object.keys(stamps)).toEqual(RENAMED_IDS)
    expect(stamps['route.comments.destroy']).not.toBe((first.stamps as Record<string, string>)['route.comments.destroy'])
  })

  test('should refuse to read an application from a directory that holds no package.json', async () => {
    const { app, plan } = await createApp('elsewhere')
    const before = await readFile(plan, 'utf8')
    await writeWorkspaceFiles(join(app, 'plans'), { 'edited.json': JSON.stringify(renamedOnTheWalk(DOCUMENT)) })

    await expect(planReviseFile(plan, { edited: 'edited.json', message: 'from elsewhere', cwd: join(app, 'plans') })).rejects.toThrow('holds no package.json')
    expect(await readFile(plan, 'utf8')).toBe(before)
  })

  test('should refuse an edited copy whose stamps differ from the plan', async () => {
    const { app, plan } = await createApp('forged')
    await writeFile(join(app, 'edited.json'), JSON.stringify({ ...renamedOnTheWalk(DOCUMENT), planVersion: 6, stamps: { 'route.comments.destroy': 'forged' } }))

    await expect(planReviseFile(plan, { edited: 'edited.json', message: 'forged', cwd: app, appState: neverRead })).rejects.toThrow('has other stamps than')
  })
})

describe('plan:revise on an approved parent', () => {
  test('should stamp nothing, so the rule for an approved plan is unchanged', async () => {
    const { app, plan } = await createApp('approved', { propose: false })
    await approvePlanFile(plan)

    const report = await planReviseFile(plan, { edited: 'edited.json', message: 'after approval', cwd: app, appState: neverRead })

    expect(report.proposed).toBeUndefined()
    expect(report.stamped).toBeUndefined()
    expect((await readJson(plan)).stamps).toBeUndefined()
  })
})
