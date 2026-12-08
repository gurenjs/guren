import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { parsePlanDocument } from '../src/plan-render'
import { readBehaviourRequests, type BehaviourRequestFindings } from '../src/plan/behaviour-requests'
import { consoleKernelEntry } from '../src/plan-scaffold'
import { emitPlanTests, planMayPassNow, type PlanTestsApp } from '../src/plan/scaffold-tests'
import { derivePlanTasks } from '../src/plan/tasks'
import { checkTypes, createTempRoot, templateCompilerOptions, TSC_TIMEOUT, writeWorkspaceFiles } from './helpers'
import { approvedAgainst, loadCommentsPlan } from './plan-fixture'

const WORKSPACE_ZOD = resolve(import.meta.dir, '../node_modules/zod')
const WORKSPACE_DRIZZLE = resolve(import.meta.dir, '../../orm/node_modules/drizzle-orm')
const TESTING_TYPES = resolve(import.meta.dir, '../../testing/dist/index.d.ts')
const NONE: BehaviourRequestFindings = { misses: [], unreadable: [], unasserted: [], unreadAssertions: [], unrun: [], unreadRuns: [], unordered: [], unreadOrders: [], unlisted: [], unreadRows: [] }
const LINES = { rows: { lines: { separator: 'tab', fields: ['id', 'title', 'publishedAt'] } }, by: [{ key: 'publishedAt', direction: 'asc' }, { key: 'id', direction: 'asc', as: 'number' }] }
const JSON_ROWS = { rows: { json: 'data' }, by: [{ key: 'id', direction: 'asc' }] }
const APP: PlanTestsApp = { entry: 'src/app.ts', modelFiles: { Comment: 'app/Models/Comment.ts', Post: 'app/Models/Post.ts' }, consoleEntry: 'src/console.ts' }

let ROOT: string
let counter = 0

type Json = Record<string, any>

/**
 * A plan of its own, not the shared comments fixture's: the comments plan at version 4 with a task
 * on Post whose behaviour runs `posts:scheduled`, and an order on the first comments behaviour.
 */
function commandPlan(edit: (document: Json) => void = () => {}): Json {
  const document = { ...structuredClone(loadCommentsPlan()), planVersion: 4 } as Json
  document.commands = [{ id: 'command.postsScheduled', command: 'guren make:command PostsScheduled --command posts:scheduled', reason: 'ops list them' }]
  document.tasks.push({
    id: 'task.scheduled',
    entity: 'Post',
    summary: 'List the scheduled posts.',
    covers: [],
    acceptance: [
      {
        id: 'AC-scheduled-1',
        description: 'posts:scheduled prints the scheduled posts soonest first.',
        kind: 'success',
        actor: 'ops',
        command: 'command.postsScheduled',
        given: [],
        expect: { exitCode: 0, order: LINES },
      },
    ],
  })
  document.tasks[0].acceptance[0].expect.order = JSON_ROWS
  edit(document)
  return approvedAgainst(document)
}

/** What plan:scaffold writes for the tests step carrying `id`. */
type Parsed = ReturnType<typeof parsePlanDocument>

function emit(document: Json, id: string, app: PlanTestsApp = APP): { plan: Parsed; output: ReturnType<typeof emitPlanTests> } {
  const plan = parsePlanDocument(document)
  const derivation = derivePlanTasks(plan)
  const task = derivation.tasks.find((candidate) => candidate.steps.some((step) => step.kind === 'tests' && step.acceptanceIds.includes(id)))!
  const step = task.steps.find((candidate) => candidate.kind === 'tests')!
  return { plan, output: emitPlanTests(plan, derivation, task, step, { slug: 'comments', planFile: 'comments.plan.json' }, app) }
}

/** The emitted file read back by `plan:verify`'s check, for the ids it carries. */
async function readBack(plan: Parsed, output: ReturnType<typeof emitPlanTests>, ids: string[]): Promise<BehaviourRequestFindings> {
  counter += 1
  const dir = join(ROOT, `app-${counter}`)
  await writeWorkspaceFiles(dir, { [output.file.path]: output.file.contents })
  return readBehaviourRequests(dir, plan, ids, { files: [output.file.path], carriers: new Map(ids.map((id) => [id, [output.file.path]])) })
}

beforeAll(async () => {
  ROOT = await createTempRoot('guren-plan-scaffold-command-')
})

afterAll(async () => {
  await rm(ROOT, { recursive: true, force: true })
})

describe('plan:scaffold on a tests step whose behaviour runs a console command', () => {
  test('should run the command by name through TestApp.console() and assert its exit code and order on the result', async () => {
    const { plan, output } = emit(commandPlan(), 'AC-scheduled-1')
    const { contents } = output.file

    expect(output.refusals).toEqual([])
    expect(output.unwritten).toEqual([])
    expect(contents).toContain("import { TestApp, type TestConsoleKernel } from '@guren/testing'")
    expect(contents).toContain("  const { kernel } = await import('../../../src/console.js')")
    expect(contents).toContain("    const kernel = await consoleKernel()\n    const result = await (await ready()).console(kernel, 'posts:scheduled')")
    expect(contents).toContain("    result.assertExitCode(0).assertOrdered({ rows: { lines: { separator: 'tab', fields: ['id', 'title', 'publishedAt'] } }, by: [{ key: 'publishedAt', direction: 'asc' }, { key: 'id', direction: 'asc', as: 'number' }] })")
    expect(contents).not.toContain('async function client(')
    expect(await readBack(plan, output, ['AC-scheduled-1'])).toEqual(NONE)
  })

  test('should write only the call when the behaviour states no exit code and no order', () => {
    const { output } = emit(commandPlan((document) => { document.tasks.at(-1).acceptance[0].expect = {} }), 'AC-scheduled-1')

    expect(output.file.contents).toContain("    await (await ready()).console(kernel, 'posts:scheduled')\n  })")
    expect(output.file.contents).not.toContain('const result')
  })

  test('should load the kernel before binding the fakes, so importing it is not counted as the command', () => {
    const { output } = emit(commandPlan((document) => {
      document.sideEffects = [{ id: 'event.postsListed', change: { kind: 'add' }, kind: 'event', name: 'PostsListed', trigger: 'the command lists posts', description: 'Posts were listed.' }]
      document.tasks.at(-1).acceptance[0].expect.sideEffects = [{ element: 'event.postsListed' }]
    }), 'AC-scheduled-1', { ...APP, sideEffectFiles: { 'event:PostsListed': 'app/Events/PostsListed.ts' } })
    const { contents } = output.file

    expect(output.unwritten).toEqual([])
    expect(contents).toContain("    const kernel = await consoleKernel()\n    using events = (await ready()).fakeEvents()\n    const result = await (await ready()).console(kernel, 'posts:scheduled')")
    expect(contents).toContain('    events.assertDispatched(PostsListed)')
  })

  test('should leave the command unwritten where no kernel can be imported, or where another task generates it', async () => {
    const noKernel = emit(commandPlan(), 'AC-scheduled-1', { ...APP, consoleEntry: undefined })
    const module = emit(commandPlan((document) => { document.commands[0].command = 'guren make:command PostsScheduled --command posts:scheduled --module billing' }), 'AC-scheduled-1')
    const twoTasks = commandPlan((document) => {
      document.tasks[0].acceptance.push({ id: 'AC-comments-9', description: 'posts:scheduled runs for a commenter too.', kind: 'success', actor: 'ops', command: 'command.postsScheduled', given: [], expect: { exitCode: 0 } })
    })
    const elsewhere = emit(twoTasks, 'AC-scheduled-1')

    expect(noKernel.output.unwritten.map((entry) => entry.reason)).toEqual(['the application has no src/console.ts that parses and exports the console kernel as kernel: run it through TestApp.console() and assert what the behaviour expects'])
    expect(noKernel.output.file.contents).not.toContain('consoleKernel')
    expect((await readBack(noKernel.plan, noKernel.output, ['AC-scheduled-1'])).unrun).toHaveLength(1)
    expect(module.output.unwritten.map((entry) => entry.reason)).toEqual(['it is written into the module billing, whose kernel a root test does not import: run it through TestApp.console() and assert what the behaviour expects'])
    expect(elsewhere.output.unwritten.map((entry) => entry.reason)).toEqual(['command.postsScheduled is generated by another task, so this test could pass before its implementation exists: run it through TestApp.console() and assert what the behaviour expects'])
  })

  test('should never list a command behaviour as one whose test may pass before its implementation', () => {
    const plan = parsePlanDocument(commandPlan())

    expect(planMayPassNow(plan, derivePlanTasks(plan), ['Comment', 'Post']).map((entry) => entry.id)).not.toContain('AC-scheduled-1')
  })

  test('should write output that typechecks beside the entry and console kernel it imports', async () => {
    const { output } = emit(commandPlan(), 'AC-scheduled-1')
    const dir = join(ROOT, 'typecheck')
    await writeWorkspaceFiles(dir, {
      [output.file.path]: output.file.contents,
      'src/app.ts': "import { createApp } from '@guren/core'\n\nconst app = createApp({ routes: () => {}, providers: [] })\n\nexport default app\n",
      'src/console.ts': "import { ConsoleKernel } from '@guren/core'\nimport app from './app.js'\n\nexport const kernel = new ConsoleKernel({ container: app.container })\n",
    })
    const options = templateCompilerOptions({
      '@/*': [join(dir, '*')],
      '@guren/testing': [TESTING_TYPES],
      zod: [WORKSPACE_ZOD],
      'drizzle-orm': [WORKSPACE_DRIZZLE],
      'drizzle-orm/*': [join(WORKSPACE_DRIZZLE, '*')],
    })

    expect(checkTypes([output.file.path, 'src/app.ts', 'src/console.ts'].map((file) => join(dir, file)), { ...options, types: ['bun-types', 'node'] })).toEqual([])
  }, TSC_TIMEOUT)
})

describe('the console kernel plan:scaffold imports', () => {
  test('should take a value export named kernel, beside an export *, and no type-only export or unreadable file', async () => {
    const entry = async (name: string, source: string | null): Promise<string | undefined> => {
      const dir = join(ROOT, `kernel-${name}`)
      await writeWorkspaceFiles(dir, source === null ? { 'src/console.ts/index.ts': '' } : { 'src/console.ts': source })
      return consoleKernelEntry(dir)
    }

    expect(await entry('const', "export * from './other.js'\nexport const kernel = make()\n")).toBe('src/console.ts')
    expect(await entry('specifier', 'const made = make()\nexport { made as kernel }\n')).toBe('src/console.ts')
    expect(await entry('type', "import type { ConsoleKernel } from '@guren/core'\nexport type { ConsoleKernel as kernel }\n")).toBeUndefined()
    expect(await entry('type-binding', "import type { ConsoleKernel } from '@guren/core'\nexport { ConsoleKernel as kernel }\n")).toBeUndefined()
    expect(await entry('directory', null)).toBeUndefined()
  })
})

describe('plan:scaffold on a tests step whose route behaviour expects an order', () => {
  test('should chain the assertion on the planned request, which plan:verify reads back', async () => {
    const { plan, output } = emit(commandPlan(), 'AC-comments-1')
    const ids = plan.tasks[0]!.acceptance.map((behaviour) => behaviour.id)

    expect(output.file.contents).toContain(".assertOrdered({ rows: { json: 'data' }, by: [{ key: 'id', direction: 'asc' }] })")
    expect(output.unwritten.map((entry) => entry.detail)).not.toContain('order')
    expect(await readBack(plan, output, ids)).toEqual(NONE)
  })

  test('should declare each path parameter once when a fallback name is also a label of the route', () => {
    const { output } = emit(commandPlan((document) => {
      document.routes.find((route: Json) => route.id === 'route.comments.destroy').path = '/comments/:result/:param1'
    }), 'AC-comments-1')
    const destroy = output.file.contents.split('\n  test(').find((block) => block.includes('${param1}/${param2}'))!
    const declared = [...destroy.matchAll(/const (\w+) = given/gu)].map((match) => match[1])

    expect(declared).toEqual(['actor', 'param1', 'param2'])
  })

  test('should keep the assertion on the request when the response is read again for its errors', async () => {
    const document = commandPlan((plan) => {
      const validation = plan.tasks[0].acceptance.find((behaviour: Json) => behaviour.expect.errors?.length)
      validation.expect.order = JSON_ROWS
    })
    const { plan, output } = emit(document, 'AC-comments-1')
    const ids = plan.tasks[0]!.acceptance.map((behaviour) => behaviour.id)

    expect(output.file.contents).toMatch(/const response = await .*\.assertOrdered\(\{ rows: \{ json: 'data' \}/u)
    expect(await readBack(plan, output, ids)).toEqual(NONE)
  })
})

describe('plan:scaffold on a tests step whose behaviour expects rows (RFC 0047 §3)', () => {
  const value = (name: string, json: string): Json => ({ name, json })
  const LISTED = { rows: { json: 'data' }, has: [value('body', '"hi"'), value('author.name', '"Ada"')] }
  const HIDDEN = { rows: { json: 'data' }, missing: [value('hidden', 'true'), value('score', '-1'), value('note', 'null')] }

  test('should chain one assertRows() per entry on the planned request, before the order, which plan:verify reads back', async () => {
    const { plan, output } = emit(commandPlan((document) => {
      document.planVersion = 6
      document.tasks[0].acceptance[0].expect.rows = [LISTED, HIDDEN]
    }), 'AC-comments-1')
    const ids = plan.tasks[0]!.acceptance.map((behaviour) => behaviour.id)

    expect(output.file.contents).toContain(
      ".assertRows({ rows: { json: 'data' }, has: { body: 'hi', 'author.name': 'Ada' } }).assertRows({ rows: { json: 'data' }, missing: { hidden: true, score: -1, note: null } }).assertOrdered(",
    )
    expect(await readBack(plan, output, ids)).toEqual(NONE)
  })

  test('should assert the rows of a console command after its exit code and before its order', async () => {
    const { plan, output } = emit(commandPlan((document) => {
      document.planVersion = 6
      document.tasks.at(-1).acceptance[0].expect.rows = [{ rows: LINES.rows, missing: [value('title', '"Draft"')] }]
    }), 'AC-scheduled-1')

    expect(output.file.contents).toContain(
      "    result.assertExitCode(0).assertRows({ rows: { lines: { separator: 'tab', fields: ['id', 'title', 'publishedAt'] } }, missing: { title: 'Draft' } }).assertOrdered(",
    )
    expect(await readBack(plan, output, ['AC-scheduled-1'])).toEqual(NONE)
  })

  test('should not count a missing row of the whole body as failing before the route exists, and count a has', () => {
    const only = (rows: Json[]): string[] =>
      emit(commandPlan((document) => {
        document.planVersion = 6
        document.tasks[0].acceptance[0].expect = { rows }
      }), 'AC-comments-1').output.unwritten.filter((entry) => entry.element === 'AC-comments-1').map((entry) => entry.detail)

    expect(only([{ rows: { json: '' }, missing: [value('body', '"Spam"')] }])).toEqual(['expect'])
    expect(only([{ rows: { json: '' }, has: [value('body', '"hi"')] }])).toEqual([])
  })
})
