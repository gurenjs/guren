import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'

import { formatPlanNext, planNextFile } from '../src/plan-next'
import { PlanDraftSchema, type PlanDraft } from '../src/plan/schema'
import { planDigest, PLAN_STATE_VERSION } from '../src/plan/state'
import { derivePlanTasks, planCommandPlacements, planCommandTasks, type PlanTaskDerivation } from '../src/plan/tasks'
import { validatePlan } from '../src/plan/validate'
import { behaviourShape } from '../src/plan/verification'
import { createTempRoot, writeWorkspaceFiles } from './helpers'
import { loadCommentsPlan, planAppState } from './plan-fixture'

const SLICE = 'task/entity/model.comment'
const STORY = 'task/story/task.scheduled'

const behaviour = (id: string, command: string): Record<string, unknown> => ({
  id, description: 'The command lists the scheduled posts.', kind: 'success', actor: 'ops', command, given: ['two scheduled posts'], expect: { exitCode: 0 },
})
const story = (acceptance: Array<Record<string, unknown>>, entity = 'Scheduled posts'): Record<string, unknown> => ({ id: 'task.scheduled', entity, summary: 'List the scheduled posts.', covers: [], acceptance })

/** The comments fixture, whose one task builds the `Comment` slice, with a command for a behaviour to run and one nothing runs. */
function document(edit: (plan: Record<string, any>) => void): PlanDraft {
  const plan = { ...structuredClone(loadCommentsPlan()), planVersion: 4 } as Record<string, any>
  plan.commands = [
    { id: 'command.postsScheduled', command: 'guren make:command PostsScheduled --command posts:scheduled', reason: 'ops list them' },
    { id: 'command.unrun', command: 'guren make:command Unrun', reason: 'nothing runs it' },
  ]
  edit(plan)
  return PlanDraftSchema.parse(plan)
}

/** Per step: its kind, the commands it runs, whether it carries the command's behaviour, and its verify commands. */
const stepsOf = (derivation: PlanTaskDerivation, taskId: string): Array<[string, string[], boolean, string[]]> =>
  (derivation.tasks.find((task) => task.id === taskId)?.steps ?? []).map((step) => [step.kind, step.elementIds.filter((id) => id.startsWith('command.')), step.acceptanceIds.includes('AC-scheduled-1'), step.verify])

describe('where a command a behaviour runs lands', () => {
  test('should give a task that only runs a command a step between its failing test and its passing one', () => {
    const derivation = derivePlanTasks(document((plan) => { plan.tasks.push(story([behaviour('AC-scheduled-1', 'command.postsScheduled')])) }))

    expect(stepsOf(derivation, STORY)).toEqual([
      ['tests', [], true, ['codegen', 'tests:fail']],
      ['commands', ['command.postsScheduled'], true, ['codegen', 'typecheck', 'tests']],
    ])
    expect(stepsOf(derivation, 'task/foundation')).toEqual([['commands', ['command.unrun'], false, ['codegen', 'typecheck']]])
    expect(derivation.tasks.find((task) => task.id === STORY)?.dependsOn).toEqual(['task/foundation'])
  })

  test('should run the generator ahead of the data step in a slice, and judge the behaviour at its last http step', () => {
    const derivation = derivePlanTasks(document((plan) => { plan.tasks[0].acceptance.push(behaviour('AC-scheduled-1', 'command.postsScheduled')) }))

    expect(stepsOf(derivation, SLICE).map(([kind, commands, judged]) => [kind, commands, judged])).toEqual([
      ['scaffold', [], false],
      ['tests', [], true],
      ['commands', ['command.postsScheduled'], false],
      ['data', [], false],
      ['http', [], true],
      ['pages', [], false],
    ])
    expect(stepsOf(derivation, SLICE)[2]![3]).toEqual(['codegen', 'typecheck'])
  })

  test('should treat two intents of one model as one task', () => {
    const plan = document((draft) => {
      draft.tasks[0].acceptance.push(behaviour('AC-scheduled-1', 'command.postsScheduled'))
      draft.tasks.push(story([behaviour('AC-scheduled-2', 'command.postsScheduled')], 'Comment'))
    })

    expect(planCommandTasks(plan)).toEqual(new Map([['command.postsScheduled', [SLICE]]]))
    expect(planCommandPlacements(plan)).toEqual(new Map([['command.postsScheduled', SLICE]]))
    expect(stepsOf(derivePlanTasks(plan), SLICE)[2]).toEqual(['commands', ['command.postsScheduled'], false, ['codegen', 'typecheck']])
    expect(validatePlan(plan, planAppState()).filter((result) => result.key === 'plan:behaviour-command-task')).toEqual([])
  })

  test('should leave a command two tasks run in Foundation, and refuse the plan', () => {
    const plan = document((draft) => {
      draft.tasks[0].acceptance.push(behaviour('AC-scheduled-1', 'command.postsScheduled'))
      draft.tasks.push(story([behaviour('AC-scheduled-2', 'command.postsScheduled')]))
    })
    const finding = validatePlan(plan, planAppState()).filter((result) => result.key === 'plan:behaviour-command-task')

    expect(planCommandTasks(plan)).toEqual(new Map([['command.postsScheduled', [SLICE, STORY]]]))
    expect(planCommandPlacements(plan)).toEqual(new Map())
    expect(stepsOf(derivePlanTasks(plan), 'task/foundation')[0]![1]).toEqual(['command.postsScheduled', 'command.unrun'])
    expect(finding.map((result) => [result.status, result.elementId, result.section, result.message])).toEqual([
      ['fail', 'command.postsScheduled', 'commands', `Behaviours of 2 tasks run "command.postsScheduled" ("${SLICE}", "${STORY}"), and a command is generated in the one task whose behaviours run it.`],
    ])
    expect(finding[0]?.translations?.ja?.message).toBe(`2 つのタスク（"${SLICE}", "${STORY}"）の振る舞いが「command.postsScheduled」を実行しています。コマンドは、それを実行する振る舞いのタスク 1 つの中で生成されます。`)
  })

  test('should make a slice that runs a command wait for the task that edits its model', () => {
    // The fixture's Comment intent covers `model.post`, so the Post slice holds none of that model's work.
    const derivation = derivePlanTasks(document((plan) => { plan.tasks.push(story([behaviour('AC-scheduled-1', 'command.postsScheduled')], 'Post')) }))
    const post = derivation.tasks.find((task) => task.id === 'task/entity/model.post')

    expect(post?.dependsOn).toEqual(['task/foundation', SLICE])
    expect(post?.steps.map((step) => step.kind)).toEqual(['tests', 'commands'])
    expect(derivation.notes.filter((note) => note.kind === 'command-reads-unstated')).toEqual([])
  })

  test('should leave in Foundation a command whose call is no make:command the reader places', () => {
    const plan = document((draft) => {
      draft.commands[0].command = 'guren make:factory Comment'
      draft.tasks.push(story([behaviour('AC-scheduled-1', 'command.postsScheduled')]))
    })

    expect(planCommandPlacements(plan)).toEqual(new Map())
    expect(stepsOf(derivePlanTasks(plan), 'task/foundation')[0]![1]).toEqual(['command.postsScheduled', 'command.unrun'])
  })

  test('should name the part of the commands step that runs a command which breaks a later step', () => {
    const plan = document((draft) => {
      draft.commands = [
        ...Array.from({ length: 5 }, (_, index) => ({ id: `command.filler${index}`, command: `guren make:command Filler${index}`, reason: 'fills the first part' })),
        { id: 'command.factory', command: 'guren make:factory Comment', reason: 'seeds comments' },
      ]
    })
    const [finding] = validatePlan(plan, planAppState()).filter((result) => result.key === 'plan:command-target')

    expect(finding?.message).toContain('so the commands step (task/foundation/commands/2) fails its typecheck')
  })

  test('should keep a command no behaviour runs in Foundation, so a plan without command behaviours derives the steps it did', () => {
    const plan = document(() => {})

    expect(planCommandTasks(plan)).toEqual(new Map())
    expect(stepsOf(derivePlanTasks(plan), 'task/foundation')).toEqual([['commands', ['command.postsScheduled', 'command.unrun'], false, ['codegen', 'typecheck']]])
  })
})

describe('the command-reads-unstated note', () => {
  const notes = (plan: PlanDraft): Array<[string, string[]]> => derivePlanTasks(plan).notes.filter((note) => note.kind === 'command-reads-unstated').map((note) => [note.message, note.ids])
  const MESSAGE = `"${STORY}" runs "command.postsScheduled", and a plan cannot say what a command reads, so the task does not wait for "${SLICE}". If a command reads a model one of them builds, name that model as the entity of the task stating its behaviours, which makes that task wait for the model's edit.`

  test('should name the tasks with work that a story task running a command does not wait for, as a warning of the plan', () => {
    const plan = document((draft) => { draft.tasks.push(story([behaviour('AC-scheduled-1', 'command.postsScheduled')])) })
    const [warning] = validatePlan(plan, planAppState()).filter((result) => result.key === 'plan:command-reads-unstated')

    expect(notes(plan)).toEqual([[MESSAGE, [STORY, 'command.postsScheduled']]])
    expect([warning?.status, warning?.elementId, warning?.title, warning?.message]).toEqual(['warn', 'command.postsScheduled', 'Plan command behaviours', MESSAGE])
    expect(warning?.translations?.ja?.message).toBe(
      `タスク "${STORY}" は 「command.postsScheduled」 を実行しますが、プランにはコマンドが読むものを書けないため、このタスクはほかのタスクの作業を待ちません。コマンドがほかのタスクの作るモデルを読む場合は、振る舞いを書くタスクの entity にそのモデルを書いてください。そのタスクがモデルの変更を待つようになります。`,
    )
  })

  test('should say nothing of a task the story task already waits for', () => {
    // A behaviour on the Comment slice's route makes the story task wait for that slice.
    const plan = document((draft) => {
      draft.tasks.push(story([behaviour('AC-scheduled-1', 'command.postsScheduled'), { ...structuredClone(draft.tasks[0].acceptance[0]), id: 'AC-scheduled-2' }]))
    })

    expect(derivePlanTasks(plan).tasks.find((task) => task.id === STORY)?.dependsOn).toEqual(['task/foundation', SLICE])
    expect(notes(plan)).toEqual([])
  })

  test('should say nothing in a slice, nor where no other task has work', () => {
    const alone = PlanDraftSchema.parse({
      planVersion: 4,
      title: 'Scheduled posts',
      summary: 'A command lists them.',
      locale: 'en',
      scope: { goals: [], nonGoals: [] },
      commands: [{ id: 'command.postsScheduled', command: 'guren make:command PostsScheduled', reason: 'ops list them' }, { id: 'command.unrun', command: 'guren make:command Unrun', reason: 'r' }],
      tasks: [story([behaviour('AC-scheduled-1', 'command.postsScheduled')])],
    })

    expect(notes(document((plan) => { plan.tasks[0].acceptance.push(behaviour('AC-scheduled-1', 'command.postsScheduled')) }))).toEqual([])
    expect(notes(alone)).toEqual([])
  })
})

describe('the shape of a command behaviour', () => {
  const withBehaviour = (edit: (plan: Record<string, any>) => void = () => {}): PlanDraft =>
    document((plan) => {
      plan.tasks[0].acceptance.push(behaviour('AC-scheduled-1', 'command.postsScheduled'))
      edit(plan)
    })

  test('should change with the generator call its command id names, and with nothing else of the command', () => {
    const shape = behaviourShape(withBehaviour(), 'AC-scheduled-1')

    expect(behaviourShape(withBehaviour((plan) => { plan.commands[0].command = 'guren make:command PostsScheduled --command posts:due' }), 'AC-scheduled-1')).not.toBe(shape)
    expect(behaviourShape(withBehaviour((plan) => { plan.commands[0].reason = 'another reason' }), 'AC-scheduled-1')).toBe(shape)
  })

  test('should leave the shape of a route behaviour as recorded red runs hold it', () => {
    // Pinned: a step record carries these, and a red run is carried to a later plan hash by them.
    expect(behaviourShape(withBehaviour(), 'AC-comments-1')).toBe('515508d575ad94b76583881eef5c5f180e0a994b3e44a7aecfded24fdfe14e31')
    expect(behaviourShape(withBehaviour(), 'AC-comments-4')).toBe('4528110cb738948c389283cf22adcf3981952d976956021ff9c958bb70b35731')
  })
})

describe('plan:next on a task that runs a command', () => {
  let root: string
  const NOW = (): Date => new Date('2026-12-05T10:00:00.000Z')
  const plan = PlanDraftSchema.parse({
    planVersion: 4,
    title: 'Scheduled posts',
    summary: 'A command lists them.',
    locale: 'en',
    scope: { goals: [], nonGoals: [] },
    commands: [{ id: 'command.postsScheduled', command: 'guren make:command PostsScheduled --command posts:scheduled', reason: 'ops list them' }],
    tasks: [story([behaviour('AC-scheduled-1', 'command.postsScheduled')])],
  })

  beforeAll(async () => {
    root = await createTempRoot('guren-plan-command-placement-')
  })

  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  test('should ask for the test first, without a route to request, then say where handle() is due', async () => {
    const file = join(root, 'scheduled.plan.json')
    await writeWorkspaceFiles(root, { 'package.json': JSON.stringify({ name: 'scheduled', type: 'module' }), 'scheduled.plan.json': JSON.stringify(plan) })
    const tests = await planNextFile(file, { appRoot: root, now: NOW })
    const record = { outcome: 'verified', planDigest: planDigest(plan), ranAt: '2026-12-05T00:00:00.000Z', durationMs: 1, commands: [], acceptance: [], incomplete: [], waived: [], fingerprint: { files: {}, environment: { runtime: 'bun', platform: 'darwin', arch: 'arm64', hostname: 'h' } } }
    await writeWorkspaceFiles(root, { '.guren/plans/scheduled.state.json': JSON.stringify({ stateVersion: PLAN_STATE_VERSION, steps: { [`${STORY}/tests`]: record } }) })
    const commands = await planNextFile(file, { appRoot: root, now: NOW })

    expect(tests.step?.id).toBe(`${STORY}/tests`)
    expect(formatPlanNext(tests, 'scheduled.plan.json')).not.toContain('Each test requests its route')
    expect(formatPlanNext(tests, 'scheduled.plan.json')).toContain('A command runs through TestApp.console()')
    expect([commands.step?.id, commands.step?.runCommands]).toEqual([`${STORY}/commands`, ['command.postsScheduled']])
    expect(formatPlanNext(commands, 'scheduled.plan.json')).toContain(
      'Behaviours of this task run command.postsScheduled: run the generator, which registers the command in src/console.ts, and write its handle() in this step, where those behaviours must pass.',
    )
  })
})
