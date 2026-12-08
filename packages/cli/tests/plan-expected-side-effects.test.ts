import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { readBracketedTokenFiles } from '../src/docs-acceptance'
import { extractClassDeclaration } from '../src/model-parser'
import { parseSourceFile } from '../src/parse-cache'
import { behaviourRequestFailure, readBehaviourRequests, type BehaviourRequestFindings } from '../src/plan/behaviour-requests'
import { behaviourCanReach, behaviourReach, planElementsWithoutBehaviour } from '../src/plan/reach'
import { emitPlanTests } from '../src/plan/scaffold-tests'
import { PlanDraftSchema, type PlanDraft } from '../src/plan/schema'
import type { PlanStepRecord } from '../src/plan/state'
import { summarize, type PlanElementStatus } from '../src/plan/status'
import { derivePlanTasks, findPlanStep, listPlanSteps } from '../src/plan/tasks'
import { validatePlan } from '../src/plan/validate'
import { applyVerification } from '../src/plan/verification'
import { FAKE_ASSERTIONS, FAKE_METHODS } from '../src/test-requests'
import { writeWorkspaceFiles } from './helpers'
import { loadCommentsPlan, planAppState } from './plan-fixture'

/** A behaviour's expected side effect, from the plan through the test skeleton to plan:verify (RFC 0044 §4), on a fixture of its own. */
const effect = (id: string, kind: string, triggeredBy?: string[]): Record<string, unknown> => ({
  id, change: { kind: 'add' }, kind, name: id.split('.').pop()!, trigger: 'when a comment is stored', ...(triggeredBy ? { triggeredBy } : {}), description: 'd',
})
const SIDE_EFFECTS = [effect('event.CommentPosted', 'event', ['action.comments.store']), effect('job.IndexComment', 'job', ['action.comments.store']), effect('mail.CommentMail', 'mail', ['action.comments.store'])]

function planExpecting(expected: Array<{ element: string; times?: number }>): PlanDraft {
  const document = { ...loadCommentsPlan(), planVersion: 3, sideEffects: SIDE_EFFECTS } as Record<string, any>
  document.tasks[0].acceptance[0].expect.sideEffects = expected
  return PlanDraftSchema.parse(document)
}

let ROOT: string
let counter = 0

beforeAll(async () => {
  ROOT = await mkdtemp(join(tmpdir(), 'guren-expected-side-effects-'))
})

afterAll(async () => {
  await rm(ROOT, { recursive: true, force: true })
})

async function judge(plan: PlanDraft, files: Record<string, string>): Promise<BehaviourRequestFindings> {
  counter += 1
  const dir = join(ROOT, `app-${counter}`)
  await writeWorkspaceFiles(dir, files)
  const wanted = new Set(['AC-comments-1'])
  const carriers = await readBracketedTokenFiles(dir, Object.keys(files).map((file) => join(dir, file)), (token) => wanted.has(token))
  return readBehaviourRequests(dir, plan, ['AC-comments-1'], { files: Object.keys(files), carriers })
}

const HEAD = "import { test } from 'bun:test'\nimport { TestApp } from '@guren/testing'\nimport application from '../src/app'\nimport { CommentPosted } from '../app/Events/CommentPosted'\n\nconst app = TestApp.fromApp(application)\n"

/** One case requesting the behaviour's route, with `body` around the request. */
function testFile(before: string, after: string, head = HEAD): Record<string, string> {
  return { 'tests/comments.test.ts': `${head}\ntest('[AC-comments-1] a signed-in user can comment', async () => {\n${before}\n  await app.post('/posts/1/comments', { body: 'hi' }).assertRedirect()\n${after}\n})\n` }
}

describe('the fake assertion check of plan:verify', () => {
  const once = planExpecting([{ element: 'event.CommentPosted' }])
  const clean = { misses: [], unreadable: [], unasserted: [], unreadAssertions: [], unrun: [], unreadRuns: [], unordered: [], unreadOrders: [], unlisted: [], unreadRows: [] }

  test('should pass a case asserting the expected event on the fake it bound before the request, or on the broadcast fake', async () => {
    expect(await judge(once, testFile('  using events = app.fakeEvents()', '  events.assertDispatched(CommentPosted)'))).toEqual(clean)
    expect(await judge(once, testFile('  using broadcasts = app.fakeBroadcasts()', '  broadcasts.assertBroadcastOn(\'comments\', CommentPosted)'))).toEqual(clean)
  })

  test('should fail a case that does not assert it, or asserts the opposite, or another class of that name', async () => {
    const unasserted = ['[AC-comments-1] no test carrying it asserts that CommentPosted is dispatched on fakeEvents() or fakeBroadcasts()']
    expect((await judge(once, testFile('  using events = app.fakeEvents()', ''))).unasserted).toEqual(unasserted)
    expect((await judge(once, testFile('  using events = app.fakeEvents()', '  events.assertNotDispatched(CommentPosted)'))).unasserted).toEqual(unasserted)
    const failure = behaviourRequestFailure(await judge(once, testFile('', '')))
    expect(failure?.reason).toBe('a behaviour\'s test does not assert, on the fake the request runs under, a side effect the behaviour expects')
  })

  test('should hold a count to the assertion that spells it, and pass assertNothingDispatched() for one that must not happen', async () => {
    const twice = planExpecting([{ element: 'event.CommentPosted', times: 2 }])
    expect((await judge(twice, testFile('  using events = app.fakeEvents()', '  events.assertDispatched(CommentPosted)'))).unasserted).toHaveLength(1)
    expect(await judge(twice, testFile('  using events = app.fakeEvents()', '  events.assertDispatchedTimes(CommentPosted, 2)'))).toEqual(clean)
    const never = planExpecting([{ element: 'event.CommentPosted', times: 0 }])
    expect(await judge(never, testFile('  using events = app.fakeEvents()', '  events.assertNothingDispatched()'))).toEqual(clean)
  })

  test('should not pass an absence asserted on a fake bound after the request, which recorded nothing of it', async () => {
    const never = planExpecting([{ element: 'event.CommentPosted', times: 0 }])
    const late = await judge(never, testFile('', '  using events = app.fakeEvents()\n  events.assertNotDispatched(CommentPosted)'))
    expect(late.unasserted).toEqual([])
    expect(late.unreadAssertions[0]).toContain("its fake is not bound before a request in the test's own body and asserted after it")
  })

  test('should not pass an assertion on a class of the planned name from another module', async () => {
    const other = HEAD.replace("'../app/Events/CommentPosted'", "'../modules/billing/app/Events/CommentPosted'")
    const result = await judge(once, testFile('  using events = app.fakeEvents()', '  events.assertDispatched(CommentPosted)', other))
    expect(result.unreadAssertions[0]).toContain('its class is imported from modules/billing/app/Events/CommentPosted, not app/Events/CommentPosted')
  })

  test('should not pass an assertion in a case that requests nothing, nor a broadcast absence for an event that must not happen', async () => {
    const elsewhere = { 'tests/comments.test.ts': `${HEAD}\ntest('[AC-comments-1] requests', async () => {\n  await app.post('/posts/1/comments', { body: 'hi' }).assertRedirect()\n})\ntest('[AC-comments-1] asserts', () => {\n  using events = app.fakeEvents()\n  events.assertDispatched(CommentPosted)\n})\n` }
    expect((await judge(once, elsewhere)).unasserted).toHaveLength(1)
    const never = planExpecting([{ element: 'event.CommentPosted', times: 0 }])
    expect((await judge(never, testFile('  using broadcasts = app.fakeBroadcasts()', '  broadcasts.assertNothingBroadcast()'))).unasserted).toHaveLength(1)
  })

  test('should read a fake assigned in a hook, and report a class or a receiver it cannot resolve apart from a miss', async () => {
    const hooked = { 'tests/comments.test.ts': `${HEAD.replace("import { test }", 'import { beforeEach, test }')}\nlet events: ReturnType<TestApp['fakeEvents']>\nbeforeEach(() => {\n  events = app.fakeEvents()\n})\ntest('[AC-comments-1] a signed-in user can comment', async () => {\n  await app.post('/posts/1/comments', { body: 'hi' }).assertRedirect()\n  events.assertDispatched(CommentPosted)\n})\n` }
    expect(await judge(once, hooked)).toEqual(clean)
    const barrel = HEAD.replace("'../app/Events/CommentPosted'", "'../app/Events'")
    const unresolved = await judge(once, testFile('  using events = app.fakeEvents()', '  events.assertDispatched(CommentPosted)', barrel))
    expect(unresolved.unasserted).toEqual([])
    expect(unresolved.unreadAssertions[0]).toContain('its class CommentPosted is not imported from a module of that name')
    const mixed = { 'tests/comments.test.ts': `${HEAD}\ntest('other', () => {\n  using fake = app.fakeQueue()\n  void fake\n})\ntest('[AC-comments-1] a signed-in user can comment', async () => {\n  using fake = app.fakeEvents()\n  await app.post('/posts/1/comments', { body: 'hi' }).assertRedirect()\n  fake.assertDispatched(CommentPosted)\n})\n` }
    expect((await judge(once, mixed)).unreadAssertions[0]).toContain('its receiver is a name the file binds to more than one kind of fake')
  })

  test('should not hold a tests:fail run to the assertion, whose class the step may not import yet', async () => {
    counter += 1
    const dir = join(ROOT, `app-${counter}`)
    const files = testFile('', '')
    await writeWorkspaceFiles(dir, files)
    const carriers = await readBracketedTokenFiles(dir, Object.keys(files).map((file) => join(dir, file)), (token) => token === 'AC-comments-1')
    const selection = { files: Object.keys(files), carriers }
    expect((await readBehaviourRequests(dir, once, ['AC-comments-1'], selection, { sideEffects: false })).unasserted).toEqual([])
    expect((await readBehaviourRequests(dir, once, ['AC-comments-1'], selection)).unasserted).toHaveLength(1)
  })

  test('should report a count it cannot read apart from a miss', async () => {
    const twice = planExpecting([{ element: 'event.CommentPosted', times: 2 }])
    const result = await judge(twice, testFile('  const n = 2\n  using events = app.fakeEvents()', '  events.assertDispatchedTimes(CommentPosted, n)'))
    expect(result.unasserted).toEqual([])
    expect(result.unreadAssertions).toEqual(['[AC-comments-1] cannot tell whether its test asserts that CommentPosted is dispatched 2 times on fakeEvents() or fakeBroadcasts(): tests/comments.test.ts:12 assertDispatchedTimes(…) (its count is not a number the file spells)'])
    expect(behaviourRequestFailure(result)?.reason).toBe('a behaviour\'s test asserts a side effect in a way this check cannot read: spell the assertion and its class in the test')
  })

  test('should fail a mail a draft expects, which no fake records by class', async () => {
    const mail = planExpecting([{ element: 'mail.CommentMail' }])
    expect((await judge(mail, testFile('', ''))).unasserted).toEqual(['[AC-comments-1] expects mail.CommentMail, which no fake asserts by class: expect an event, job or notification'])
  })
})

describe('the tests step of an expected side effect', () => {
  const emit = (plan: PlanDraft, sideEffectFiles: Record<string, string>) => {
    const derivation = derivePlanTasks(plan)
    const found = findPlanStep(derivation, 'task/entity/model.comment/tests')!
    return emitPlanTests(plan, derivation, found.task, found.step, { slug: 'comments', planFile: 'comments.plan.json' }, {
      entry: 'src/app.ts',
      modelFiles: { Comment: 'app/Models/Comment.ts', Post: 'app/Models/Post.ts' },
      sideEffectFiles,
    })
  }

  test('should bind each fake before the request and assert after it, which plan:verify then reads, and fail once the assertion is gone', async () => {
    const plan = planExpecting([{ element: 'event.CommentPosted' }, { element: 'job.IndexComment', times: 0 }])
    const output = emit(plan, { 'event:CommentPosted': 'app/Events/CommentPosted.ts', 'job:IndexComment': 'app/Jobs/IndexComment.ts' })
    const contents = output.file.contents
    expect(output.unwritten.filter((entry) => entry.detail.startsWith('sideEffects'))).toEqual([])
    expect(contents).toContain("import { CommentPosted } from '../../../app/Events/CommentPosted.js'")
    const test = contents.slice(contents.indexOf('[AC-comments-1]'))
    const request = test.indexOf('.post(')
    expect(test.indexOf('const http = await client(actor)')).toBeLessThan(test.indexOf('using events'))
    expect(test.indexOf('using events = (await ready()).fakeEvents()')).toBeLessThan(request)
    expect(test.indexOf('using queue = (await ready()).fakeQueue()')).toBeLessThan(request)
    expect(test.indexOf('events.assertDispatched(CommentPosted)')).toBeGreaterThan(request)
    expect(test.indexOf('queue.assertNotPushed(IndexComment)')).toBeGreaterThan(request)

    expect((await judge(plan, { [output.file.path]: contents })).unasserted).toEqual([])
    const removed = contents.replace('    events.assertDispatched(CommentPosted)\n', '')
    expect((await judge(plan, { [output.file.path]: removed })).unasserted).toEqual(['[AC-comments-1] no test carrying it asserts that CommentPosted is dispatched on fakeEvents() or fakeBroadcasts()'])
  })

  test('should leave one sent behind an event the same test fakes as an unwritten() call, which the checks warn about', () => {
    const document = { ...loadCommentsPlan(), planVersion: 3, sideEffects: [
      effect('event.CommentPosted', 'event', ['action.comments.store']),
      effect('listener.NotifyAuthor', 'listener', ['event.CommentPosted']),
      effect('notification.NewComment', 'notification', ['listener.NotifyAuthor']),
    ] } as Record<string, any>
    document.tasks[0].acceptance[0].expect.sideEffects = [{ element: 'event.CommentPosted' }, { element: 'notification.NewComment' }]
    const plan = PlanDraftSchema.parse(document)
    const output = emit(plan, { 'event:CommentPosted': 'app/Events/CommentPosted.ts', 'notification:NewComment': 'app/Notifications/NewComment.ts' })
    expect(output.unwritten).toContainEqual({ element: 'AC-comments-1', detail: 'sideEffects notification.NewComment', reason: 'NewComment is sent behind CommentPosted, and this test fakes events: assert it in a second test carrying this id that does not' })
    expect(output.file.contents).not.toContain('fakeNotifications()')
    const warned = validatePlan(plan, planAppState()).filter((result) => result.key === 'plan:expected-side-effect')
    expect(warned.map((result) => [result.elementId, result.status])).toEqual([['AC-comments-1', 'warn']])
  })

  test('should leave one behind an event the behaviour does not expect, which the fake of another event still keeps from running', () => {
    const document = { ...loadCommentsPlan(), planVersion: 3, sideEffects: [
      effect('event.CommentPosted', 'event', ['action.comments.store']),
      effect('event.PostTouched', 'event', ['action.comments.store']),
      effect('listener.NotifyAuthor', 'listener', ['event.PostTouched']),
      effect('notification.NewComment', 'notification', ['listener.NotifyAuthor']),
    ] } as Record<string, any>
    document.tasks[0].acceptance[0].expect.sideEffects = [{ element: 'event.CommentPosted' }, { element: 'notification.NewComment' }]
    const plan = PlanDraftSchema.parse(document)
    const output = emit(plan, { 'event:CommentPosted': 'app/Events/CommentPosted.ts', 'notification:NewComment': 'app/Notifications/NewComment.ts' })
    expect(output.unwritten.map((entry) => entry.detail)).toContain('sideEffects notification.NewComment')
    expect(validatePlan(plan, planAppState()).filter((result) => result.key === 'plan:expected-side-effect').map((result) => result.status)).toEqual(['warn'])
  })

  test('should leave one whose class it cannot import, or whose name the file binds, as an unwritten() call', () => {
    const plan = planExpecting([{ element: 'event.CommentPosted' }])
    expect(emit(plan, {}).unwritten).toContainEqual({ element: 'AC-comments-1', detail: 'sideEffects event.CommentPosted', reason: 'no file at app/Events/CommentPosted.ts exports CommentPosted yet, so the test cannot import it' })
    expect(emit(plan, {}).file.contents).not.toContain('fakeEvents()')
  })
})

describe('the reach of an expected side effect', () => {
  test('should reach the side effects a behaviour names and leave the rest to the approval', () => {
    const plan = planExpecting([{ element: 'event.CommentPosted' }])
    expect(behaviourReach(plan, ['AC-comments-1']).has('event.CommentPosted')).toBe(true)
    expect(behaviourReach(plan, ['AC-comments-1']).has('job.IndexComment')).toBe(false)
    expect(behaviourCanReach(plan).has('job.IndexComment')).toBe(false)
    expect(planElementsWithoutBehaviour(plan).map((entry) => entry.id)).toEqual(expect.arrayContaining(['job.IndexComment', 'mail.CommentMail']))
    expect(planElementsWithoutBehaviour(plan).map((entry) => entry.id)).not.toContain('event.CommentPosted')
  })

  test('should reach nothing through an expectation that a side effect never happens, which a test passes before it exists', () => {
    const plan = planExpecting([{ element: 'job.IndexComment', times: 0 }])
    expect(behaviourReach(plan, ['AC-comments-1']).has('job.IndexComment')).toBe(false)
    expect(planElementsWithoutBehaviour(plan).map((entry) => entry.id)).toContain('job.IndexComment')
  })

  test('should refuse a behaviour that expects a mail, which no test can assert by class', () => {
    const results = validatePlan(planExpecting([{ element: 'mail.CommentMail' }]), planAppState()).filter((result) => result.key === 'plan:expected-side-effect')
    expect(results.map((result) => [result.elementId, result.status])).toEqual([['AC-comments-1', 'fail']])
    expect(results[0]!.message).toContain('fakeMail() records the message and not the class that built it')
  })
})

describe('the records that lift an expected side effect', () => {
  const RECORD: PlanStepRecord = {
    outcome: 'verified',
    planDigest: 'digest',
    ranAt: 't',
    durationMs: 1,
    commands: [],
    acceptance: [],
    incomplete: [],
    waived: [],
    fingerprint: { files: { 'app/x.ts': 'h' }, environment: { runtime: 'bun', platform: 'darwin', arch: 'arm64', hostname: 'test' } },
  }
  const event: PlanElementStatus = { id: 'event.CommentPosted', section: 'sideEffects', change: 'add', label: 'CommentPosted', state: 'wired', properties: [], notes: [], completesAt: 'wired', files: ['app/x.ts'] }

  test('should lift it only from a record whose tests run read its assertion, never from one written before the check', () => {
    const plan = planExpecting([{ element: 'event.CommentPosted' }])
    const derivation = derivePlanTasks(plan)
    const lift = (record: PlanStepRecord) => {
      const records = Object.fromEntries(listPlanSteps(derivation).map(({ step }) => [step.id, record]))
      return applyVerification({ elements: [event], summary: summarize([event]) }, derivation, records, 'digest', new Map([['app/x.ts', 'h']]), plan).status.elements[0]!
    }
    expect(lift(RECORD).hold?.kind).toBe('unreached')
    expect(lift({ ...RECORD, assertedSideEffects: ['event.CommentPosted'] }).state).toBe('verified')
  })
})

describe('the fakes plan:verify reads', () => {
  const source = (file: string) => fileURLToPath(new URL(`../../testing/src/${file}`, import.meta.url))

  /** Public instance methods of `className` in `file` whose names start with `prefix`. */
  async function methods(file: string, className: string, prefix: string): Promise<string[]> {
    const ast = parseSourceFile(await readFile(source(file), 'utf8'), file)
    if (!ast) throw new Error(`Could not parse ${file}.`)
    for (const node of ast.program.body) {
      const declaration = extractClassDeclaration(node)
      if (declaration?.id?.name !== className) continue
      return declaration.body.body.flatMap((member) =>
        member.type === 'ClassMethod' && !member.static && member.accessibility !== 'private' && member.key.type === 'Identifier' && member.key.name.startsWith(prefix) ? [member.key.name] : [])
    }
    throw new Error(`No ${className} in ${file}.`)
  }

  test('should know every assertion of each fake, and every TestApp member binding one it reads', async () => {
    const classes = { events: ['event.ts', 'FakeEvent'], broadcasts: ['broadcast.ts', 'FakeBroadcasts'], queue: ['queue.ts', 'FakeQueue'], notifications: ['notifications.ts', 'FakeNotifications'] } as const
    for (const [kind, [file, className]] of Object.entries(classes)) {
      expect(Object.keys(FAKE_ASSERTIONS[kind as keyof typeof classes]).sort()).toEqual((await methods(file, className, 'assert')).sort())
    }
    // fakeMail() records no class and fakeAi() no side effect, so neither is read.
    expect(Object.keys(FAKE_METHODS).sort()).toEqual((await methods('test-app.ts', 'TestApp', 'fake')).filter((name) => name !== 'fakeMail' && name !== 'fakeAi').sort())
  })
})
