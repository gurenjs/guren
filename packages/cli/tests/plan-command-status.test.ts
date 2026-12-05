import { describe, expect, test } from 'bun:test'

import type { AppConsoleCommand, AppConsoleCommands } from '../src/console-commands'
import type { PlanAppDetail } from '../src/plan/app-detail'
import { consoleCommandTargets, listPlanAppTargets } from '../src/plan/app-targets'
import { judgeFreshness, stampContextHash } from '../src/plan/freshness'
import { PlanDraftSchema, type PlanDraft } from '../src/plan/schema'
import { judgePlan, type PlanElementStatus } from '../src/plan/status'
import { settleBuiltFindings, validatePlan } from '../src/plan/validate'
import { loadCommentsPlan, planAppState } from './plan-fixture'

const FILE = 'app/Console/Commands/PostsScheduledCommand.ts'
/** The declaration the plan's own `make:command` call leaves. */
const OWN = { name: 'posts:scheduled', module: null, file: FILE }

const behaviour = (id: string, command: string): Record<string, unknown> => ({
  id, description: 'The command lists the scheduled posts.', kind: 'success', actor: 'ops', command, given: ['two scheduled posts'], expect: { exitCode: 0 },
})

/** The comments fixture with a `posts:scheduled` command a behaviour runs, one in a module, and one no behaviour runs. */
function document(edit: (plan: Record<string, any>) => void = () => {}): PlanDraft {
  const plan = { ...structuredClone(loadCommentsPlan()), planVersion: 4 } as Record<string, any>
  plan.commands = [
    { id: 'command.postsScheduled', command: 'guren make:command PostsScheduled --command posts:scheduled', reason: 'ops list them' },
    { id: 'command.unrun', command: 'guren make:command Unrun', reason: 'nothing runs it' },
  ]
  plan.tasks.push({ id: 'task.scheduled', entity: 'Post', summary: 'List the scheduled posts.', covers: [], acceptance: [behaviour('AC-scheduled-1', 'command.postsScheduled')] })
  edit(plan)
  return PlanDraftSchema.parse(plan)
}

const KEYS = ['plan:behaviour-command', 'plan:app-collision', 'plan:app-unreadable']
const findings = (plan: PlanDraft, app = planAppState()): Array<[string, string, string | undefined, string]> =>
  validatePlan(plan, app).filter((result) => KEYS.includes(result.key)).map((result) => [result.key, result.status, result.elementId, result.message])

describe('the application target of a command a behaviour runs', () => {
  test('should be the console name its call registers, for a call that reads in the project root', () => {
    const plan = document((draft) => {
      draft.commands.push(
        { id: 'command.inModule', command: 'guren make:command Invoice --module billing', reason: 'r' },
        { id: 'command.unread', command: 'guren make:command Other -fc other', reason: 'r' },
      )
      draft.tasks[1].acceptance.push(behaviour('AC-scheduled-2', 'command.inModule'), behaviour('AC-scheduled-3', 'command.unread'))
    })

    expect(consoleCommandTargets(plan)).toEqual([
      { id: 'command.postsScheduled', section: 'commands', appSection: 'consoleCommands', current: 'posts:scheduled', kind: 'add', noun: 'console command', perRoot: false, file: FILE },
    ])
    expect(listPlanAppTargets(plan).filter((target) => target.section === 'commands').map((target) => target.id)).toEqual(['command.postsScheduled'])
  })

  test('should give a plan no behaviour of which runs a command no target, so its stamp does not move', () => {
    const plan = PlanDraftSchema.parse(loadCommentsPlan())

    expect(consoleCommandTargets(plan)).toEqual([])
    expect(Object.keys(stampContextHash(plan, planAppState()).contextHash).some((id) => id.startsWith('command.'))).toBe(false)
  })
})

describe('a command behaviour against the application', () => {
  test('should fail a console name the application already registers, in any root', () => {
    const app = planAppState({ consoleCommands: [{ name: 'posts:scheduled', module: 'billing', file: `modules/billing/${FILE}` }] })

    expect(findings(document(), app)).toEqual([
      ['plan:app-collision', 'fail', 'command.postsScheduled', 'The console command "posts:scheduled" already exists in this application.'],
    ])
    expect(validatePlan(document(), app).find((result) => result.key === 'plan:app-collision')?.translations?.ja?.message).toBe('コンソールコマンド「posts:scheduled」は、このアプリケーションにすでにあります。')
  })

  test('should fail an application with no src/console.ts, once for each command', () => {
    const plan = document((draft) => { draft.tasks[1].acceptance.push(behaviour('AC-scheduled-2', 'command.postsScheduled')) })

    expect(findings(plan, planAppState({ consoleEntry: 'absent' }))).toEqual([
      ['plan:behaviour-command', 'fail', 'AC-scheduled-1', 'Behaviour "AC-scheduled-1" runs "command.postsScheduled", and the application has no src/console.ts, where a generated command is registered.'],
    ])
    expect(findings(plan, planAppState({ consoleEntry: 'unparsed' }))).toEqual([])
  })

  test('should warn that the names could not be read only for a plan a behaviour of which runs a command', () => {
    const app = planAppState({ consoleCommands: { unreadable: 'the static signature of XCommand in app/Console/Commands/XCommand.ts is not a string literal that names a command' } })

    expect(findings(document(), app)).toEqual([
      ['plan:app-unreadable', 'warn', undefined, "The application's console commands could not be read (the static signature of XCommand in app/Console/Commands/XCommand.ts is not a string literal that names a command), so the plan's console commands were neither confirmed nor refuted."],
    ])
    expect(findings(PlanDraftSchema.parse(loadCommentsPlan()), app)).toEqual([])
  })

  test('should settle the name as built once the plan itself has generated the command', () => {
    const draft = document()
    const plan = { ...draft, baseline: { rev: 'abc123', contextHash: stampContextHash(draft, planAppState()).contextHash } }
    const built = planAppState({ consoleCommands: [OWN] })
    const settled = settleBuiltFindings(plan, built, validatePlan(plan, built))

    expect(settled.built).toEqual(['command.postsScheduled'])
    expect(settled.checks.filter((result) => result.elementId === 'command.postsScheduled').map((result) => [result.key, result.status])).toEqual([['plan:app-collision', 'pass']])
    expect(judgeFreshness(plan, built).elements.find((element) => element.id === 'command.postsScheduled')).toMatchObject({ verdict: 'fresh', basis: 'built' })
  })

  test.each([
    ['a module', [{ name: 'posts:scheduled', module: 'billing', file: `modules/billing/${FILE}` }]],
    ['another class of the project root', [{ name: 'posts:scheduled', module: null, file: 'app/Console/Commands/OtherCommand.ts' }]],
    ['a second class beside its own', [OWN, { name: 'posts:scheduled', module: null, file: 'app/Console/Commands/OtherCommand.ts' }]],
  ])('should keep failing a name %s declares after approval, which the plan did not build', (_where, consoleCommands) => {
    const draft = document()
    const plan = { ...draft, baseline: { rev: 'abc123', contextHash: stampContextHash(draft, planAppState()).contextHash } }
    const app = planAppState({ consoleCommands })
    const settled = settleBuiltFindings(plan, app, validatePlan(plan, app))

    expect(settled.built).toEqual([])
    expect(settled.checks.filter((result) => result.elementId === 'command.postsScheduled').map((result) => [result.key, result.status])).toEqual([['plan:app-collision', 'fail']])
    expect(judgeFreshness(plan, app).elements.find((element) => element.id === 'command.postsScheduled')?.verdict).toBe('stale')
  })

  test('should fail a name a signature that did read registers, beside one that did not', () => {
    const app = planAppState({ consoleCommands: { unreadable: 'unread' }, knownConsoleCommands: [{ name: 'posts:scheduled', module: null, file: 'app/Console/Commands/OtherCommand.ts' }] })

    expect(findings(document(), app).map(([key, status, id]) => [key, status, id])).toEqual([
      ['plan:app-unreadable', 'warn', undefined],
      ['plan:app-collision', 'fail', 'command.postsScheduled'],
    ])
  })

  test('should stamp a console name that is a key of Object.prototype', () => {
    const plan = document((draft) => { draft.commands[0].command = 'guren make:command PostsScheduled --command __proto__' })
    const absent = stampContextHash(plan, planAppState()).contextHash['command.postsScheduled']
    const present = stampContextHash(plan, planAppState({ consoleCommands: [{ ...OWN, name: '__proto__' }] })).contextHash['command.postsScheduled']

    expect(typeof absent).toBe('string')
    expect(present === absent).toBe(false)
  })
})

describe('a command a revision comes to run after the baseline', () => {
  const built = planAppState({ consoleCommands: [OWN] })
  // Stamped while no behaviour ran the command, so the baseline holds no hash for it.
  const baseline = { rev: 'abc123', contextHash: stampContextHash(document((plan) => { plan.tasks.pop() }), planAppState()).contextHash }

  test('should warn, not fail, on its name once the application holds it', () => {
    const plan = { ...document(), baseline }
    const settled = settleBuiltFindings(plan, built, validatePlan(plan, built))
    const finding = settled.checks.find((result) => result.elementId === 'command.postsScheduled')

    expect(Object.hasOwn(plan.baseline.contextHash, 'command.postsScheduled')).toBe(false)
    expect([finding?.key, finding?.status]).toEqual(['plan:app-unjudged', 'warn'])
    expect(finding?.message).toBe('The console command "posts:scheduled" already exists in this application. The baseline holds no hash for this command, which no behaviour ran when the plan was stamped, so whether this plan generated it cannot be told; the application reads as the plan leaves it.')
    expect(settled.built).toEqual([])
  })

  test('should read its own class beside a signature that cannot be read, and fail a second holder', () => {
    const plan = { ...document(), baseline }
    const judged = (known: Array<typeof OWN>): Array<[string, string]> => {
      const app = planAppState({ consoleCommands: { unreadable: 'unread' }, knownConsoleCommands: known })
      return settleBuiltFindings(plan, app, validatePlan(plan, app)).checks.filter((result) => result.elementId === 'command.postsScheduled').map((result) => [result.key, result.status])
    }

    expect(judged([OWN])).toEqual([['plan:app-unjudged', 'warn']])
    expect(judged([OWN, { ...OWN, file: 'app/Console/Commands/OtherCommand.ts' }])).toEqual([['plan:app-collision', 'fail']])
  })

  test('should leave nothing to settle while the application does not hold the name', () => {
    const plan = { ...document(), baseline }

    expect(settleBuiltFindings(plan, planAppState(), validatePlan(plan, planAppState())).checks.filter((result) => result.elementId === 'command.postsScheduled')).toEqual([])
  })
})

describe('plan:status on a command a behaviour runs', () => {
  const found = (overrides: Partial<AppConsoleCommand> = {}): AppConsoleCommand => ({ className: 'PostsScheduledCommand', file: FILE, module: null, name: 'posts:scheduled', registered: true, ...overrides })
  const reading = (commands: AppConsoleCommand[], overrides: Partial<AppConsoleCommands> = {}): AppConsoleCommands => ({ commands, unparsed: [], entry: 'present', ...overrides })

  /** Only the commands are judged: the plan holds nothing else for a reader to look up. */
  const plan = PlanDraftSchema.parse({
    planVersion: 4,
    title: 'Scheduled posts',
    summary: 'A command lists them.',
    locale: 'en',
    scope: { goals: [], nonGoals: [] },
    commands: [
      { id: 'command.postsScheduled', command: 'guren make:command PostsScheduled --command posts:scheduled', reason: 'ops list them' },
      { id: 'command.unrun', command: 'guren make:command Unrun', reason: 'nothing runs it' },
    ],
    tasks: [{ id: 'task.scheduled', entity: 'Post', summary: 'List the scheduled posts.', covers: [], acceptance: [behaviour('AC-scheduled-1', 'command.postsScheduled')] }],
  })
  const status = (consoleCommands: PlanAppDetail['consoleCommands'] | null, id = 'command.postsScheduled'): PlanElementStatus => {
    const detail = consoleCommands === null ? undefined : ({ consoleCommands } as unknown as PlanAppDetail)
    return judgePlan(plan, planAppState(detail ? { detail } : {})).elements.find((element) => element.id === id)!
  }

  test('should be planned until the class the call writes exists', () => {
    expect(status(reading([found({ className: 'OtherCommand', file: 'app/Console/Commands/OtherCommand.ts' })]))).toMatchObject({ state: 'planned', completesAt: 'wired', files: [] })
    // A module's class of that name is another command.
    expect(status(reading([found({ module: 'billing', file: `modules/billing/${FILE}` })])).state).toBe('planned')
  })

  test('should be present once the class registers the planned name, and wired once src/console.ts registers the class', () => {
    const present = status(reading([found({ registered: false })]))
    const wired = status(reading([found()]))

    expect(present.state).toBe('present')
    expect(present.notes).toEqual([`Not confirmed as wired: src/console.ts does not import PostsScheduledCommand from ${FILE} and use it.`])
    expect(wired.state).toBe('wired')
    expect(wired.properties).toEqual([{ property: 'signature', verdict: 'match', planned: 'posts:scheduled', actual: 'posts:scheduled', existence: true }])
    expect(wired.files).toEqual([FILE, 'src/console.ts'])
  })

  test('should say why the entry registers nothing', () => {
    expect(status(reading([found({ registered: false })], { entry: 'absent' }))).toMatchObject({ state: 'present', notes: ['Not confirmed as wired: the application has no src/console.ts.'], files: [FILE] })
    expect(status(reading([found({ registered: undefined })], { entry: 'unparsed' })).notes).toEqual(['Not confirmed as wired: src/console.ts does not parse.'])
  })

  test('should be drifted when the class registers another name', () => {
    const drifted = status(reading([found({ name: 'posts:other' })]))

    expect(drifted.state).toBe('drifted')
    expect(drifted.properties).toEqual([{ property: 'signature', verdict: 'differ', planned: 'posts:scheduled', actual: 'posts:other' }])
  })

  test('should be blocked where the class cannot be read', () => {
    expect(status(reading([found({ name: undefined })]))).toMatchObject({ state: 'blocked', reason: `the static signature of PostsScheduledCommand in ${FILE} is not a string literal that names a command` })
    expect(status(reading([], { unparsed: [FILE] }))).toMatchObject({ state: 'blocked', reason: `${FILE} does not parse` })
    expect(status({ unreadable: 'app/Console/Commands would not open (EACCES)' })).toMatchObject({ state: 'blocked', reason: 'app/Console/Commands would not open (EACCES)' })
    expect(status(null).state).toBe('blocked')
  })

  test('should leave a command no behaviour runs unjudged, as before', () => {
    expect(status(reading([found()]), 'command.unrun')).toMatchObject({ state: 'unjudged', reason: 'Nothing reads whether a command has been run.', completesAt: 'present' })
  })
})
