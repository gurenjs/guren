import { describe, expect, test } from 'bun:test'

import { consoleCommandName } from '../src/console-name'
import { parsePlanDocument } from '../src/plan-render'
import { behaviourRequestsHold, judgeBehaviourRequests } from '../src/plan/behaviour-requests'
import { readPlanConsoleCommand } from '../src/plan/console-command'
import type { PlanConsoleCommand } from '../src/plan/console-command'
import { behaviourReach, planElementsWithoutBehaviour } from '../src/plan/reach'
import { listPlanReferences } from '../src/plan/references'
import { planLinks } from '../src/plan/render'
import { emitPlanTests } from '../src/plan/scaffold-tests'
import { PlanDraftSchema, type PlanDraft } from '../src/plan/schema'
import { derivePlanTasks, listPlanSteps } from '../src/plan/tasks'
import { validatePlan } from '../src/plan/validate'
import { versionFor } from '../src/plan/version'
import { approvedAgainst, loadCommentsPlan, planAppState } from './plan-fixture'

/** A behaviour that runs a console command, and an order expectation (RFC 0046 §3): plan version 4. */
const ORDER = {
  rows: { lines: { separator: 'tab', fields: ['id', 'title', 'publishedAt'] } },
  by: [
    { key: 'publishedAt', direction: 'asc' },
    { key: 'id', direction: 'asc', as: 'number' },
  ],
}

const command = (id: string, text: string): Record<string, unknown> => ({ id, command: text, reason: 'the ops team lists the scheduled posts' })

const scheduled = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'AC-scheduled-1',
  description: 'posts:scheduled prints the scheduled posts soonest first.',
  kind: 'success',
  actor: 'ops',
  command: 'command.postsScheduled',
  given: ['three scheduled posts, inserted latest first'],
  expect: { exitCode: 0, order: ORDER },
  ...extra,
})

/** The comments fixture at `version`, with the `posts:scheduled` command, the behaviour that runs it, and whatever `edit` changes. */
function document(version: number, edit: (plan: Record<string, any>) => void = () => {}): Record<string, any> {
  const plan = { ...structuredClone(loadCommentsPlan()), planVersion: version } as Record<string, any>
  plan.commands = [command('command.postsScheduled', 'guren make:command PostsScheduled --command posts:scheduled')]
  plan.tasks.push({ id: 'task.scheduled', entity: 'Post', summary: 'List the scheduled posts.', covers: [], acceptance: [scheduled()] })
  edit(plan)
  return plan
}

const parse = (input: Record<string, unknown>): PlanDraft => PlanDraftSchema.parse(input)
const issues = (input: Record<string, unknown>): string[] => {
  const parsed = PlanDraftSchema.safeParse(input)
  return parsed.success ? [] : parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`)
}
const KEYS = ['plan:behaviour-command', 'plan:command-expect', 'plan:order-rows', 'plan:order-given']
const findings = (plan: PlanDraft): Array<[string, string, string | undefined, string]> =>
  validatePlan(plan, planAppState()).filter((result) => KEYS.includes(result.key)).map((result) => [result.key, result.status, result.elementId, result.message])

describe('the plan schema at version 4', () => {
  test('should refuse a command, an exit code and an order below version 4, naming what needs it', () => {
    expect(issues(document(3))).toEqual([
      'tasks.acceptance.command: needs planVersion 4',
      'tasks.acceptance.expect.exitCode: needs planVersion 4',
      'tasks.acceptance.expect.order: needs planVersion 4',
    ])
  })

  test('should read a version 4 plan, and keep a lower version that uses none of it', () => {
    expect(parse(document(4)).tasks[1]?.acceptance[0]).toMatchObject({ command: 'command.postsScheduled', expect: { exitCode: 0, order: ORDER } })
    for (const version of [1, 2, 3]) expect(parse({ ...loadCommentsPlan(), planVersion: version }).planVersion).toBe(version)
  })

  test('should hold a behaviour to one of a route and a command', () => {
    expect(issues(document(4, (plan) => { plan.tasks[1].acceptance[0].route = 'route.comments.store' }))).toEqual([
      'tasks.1.acceptance.0: names a route and a command; a behaviour runs one of them',
    ])
    expect(issues(document(4, (plan) => { delete plan.tasks[1].acceptance[0].command }))).toEqual(['tasks.1.acceptance.0: needs a route or a command'])
  })

  test('should leave a behaviour that uses none of the fields without them, so it hashes as before', () => {
    const [behaviour] = parse({ ...loadCommentsPlan(), planVersion: 4 }).tasks[0]!.acceptance
    expect(Object.keys(behaviour!)).not.toContain('command')
    expect(Object.keys(behaviour!.expect)).toEqual(['status', 'database'])
  })

  test('should refuse an order with no key, a field list with no field, and an exit code past a byte', () => {
    const withOrder = (order: unknown) => issues(document(4, (plan) => { plan.tasks[1].acceptance[0].expect.order = order })).length
    expect(withOrder({ ...ORDER, by: [] })).toBeGreaterThan(0)
    expect(withOrder({ rows: { lines: { separator: 'tab', fields: [] } }, by: ORDER.by })).toBeGreaterThan(0)
    expect(withOrder({ rows: { lines: { separator: 'pipe', fields: ['id'] } }, by: ORDER.by })).toBeGreaterThan(0)
    expect(issues(document(4, (plan) => { plan.tasks[1].acceptance[0].expect.exitCode = 256 })).length).toBeGreaterThan(0)
  })

  test('should move a plan up to version 4 for any of the three, never down', () => {
    expect(versionFor({ tasks: [{ acceptance: [{ command: 'command.x', expect: {} }] }] }, 1)).toBe(4)
    expect(versionFor({ tasks: [{ acceptance: [{ expect: { exitCode: 0 } }] }] }, 3)).toBe(4)
    expect(versionFor({ tasks: [{ acceptance: [{ expect: { order: ORDER } }] }] }, 2)).toBe(4)
    expect(versionFor({ tasks: [{ acceptance: [{ expect: {} }] }] }, 3)).toBe(3)
  })
})

describe('the console command a commands element writes', () => {
  test('should give the name make:command registers: the --command signature, else the kebab-cased class name', () => {
    expect(consoleCommandName('PostsScheduled')).toBe('posts-scheduled')
    expect(consoleCommandName('ImportUsersCommand')).toBe('import-users')
    expect(consoleCommandName('PostsScheduled', 'posts:scheduled {--days=}')).toBe('posts:scheduled')
  })

  test.each<[string, PlanConsoleCommand]>([
    ['guren make:command PostsScheduled --command posts:scheduled', { name: 'posts:scheduled', className: 'PostsScheduledCommand', module: undefined }],
    ['bunx guren make:command PostsScheduled -c=posts:scheduled', { name: 'posts:scheduled', className: 'PostsScheduledCommand', module: undefined }],
    ['guren make:command PostsScheduled', { name: 'posts-scheduled', className: 'PostsScheduledCommand', module: undefined }],
    ['guren make:command PostsScheduledCommand --force -c posts:scheduled', { name: 'posts:scheduled', className: 'PostsScheduledCommand', module: undefined }],
    ['guren make:command PostsScheduled --c posts:scheduled', { name: 'posts:scheduled', className: 'PostsScheduledCommand', module: undefined }],
    ['guren make:command PostsScheduled --module Billing', { name: 'posts-scheduled', className: 'PostsScheduledCommand', module: 'billing' }],
    ['guren make:command PostsScheduled -M billing -c posts:scheduled', { name: 'posts:scheduled', className: 'PostsScheduledCommand', module: 'billing' }],
    ['guren make:command --command posts:scheduled', { unread: 'words' }],
    // Spellings the registry's parser reads another way than a word-by-word reader would.
    ['guren make:command PostsScheduled -fc posts:scheduled', { unread: 'words' }],
    ['guren make:command PostsScheduled -cposts:scheduled', { unread: 'words' }],
    ['guren make:command PostsScheduled -command posts:scheduled', { unread: 'words' }],
    ['guren make:command PostsScheduled --no-command', { unread: 'words' }],
    ['guren make:command PostsScheduled --command a:b --command c:d', { unread: 'words' }],
    ['guren make:command PostsScheduled -c a:b --command=c:d', { unread: 'words' }],
    ['guren make:command PostsScheduled --c list --command posts:scheduled', { unread: 'words' }],
    ['guren make:command PostsScheduled --force --f', { unread: 'words' }],
    ['guren make:command PostsScheduled --force=true', { unread: 'words' }],
    ['guren make:command PostsScheduled --M billing', { unread: 'words' }],
    ['guren make:command PostsScheduled --command -h', { unread: 'words' }],
    ['guren make:command PostsScheduled --command=--help', { unread: 'words' }],
    ['guren make:command PostsScheduled --force posts:scheduled', { unread: 'words' }],
    ['guren make:command Admin/PostsScheduled', { unread: 'words' }],
    ['guren make:model Post', { unread: 'generator' }],
    ['guren db:migrate', { unread: 'refused' }],
  ])('should read %s', (text, expected) => {
    expect(readPlanConsoleCommand(text)).toEqual(expected)
  })
})

describe('the reference from a behaviour to its command', () => {
  test('should list it, expecting a commands element', () => {
    const reference = listPlanReferences(parse(document(4))).find((entry) => entry.field === 'acceptance.command')
    expect(reference).toMatchObject({ from: { id: 'AC-scheduled-1', section: 'acceptance' }, to: 'command.postsScheduled', expected: ['commands'], label: 'The behaviour command' })
  })

  test('should fail a command no element declares, or one that is no command', () => {
    const plan = parse(document(4, (draft) => {
      draft.tasks[1].acceptance.push(scheduled({ id: 'AC-scheduled-2', command: 'command.missing' }), scheduled({ id: 'AC-scheduled-3', command: 'model.post' }))
    }))
    const messages = validatePlan(plan, planAppState()).filter((result) => result.key === 'plan:reference' && result.elementId?.startsWith('AC-scheduled')).map((result) => result.message)
    expect(messages).toEqual([
      'The behaviour command names "command.missing", which is no plan element; commands was expected.',
      'The behaviour command names "model.post", which is a models element; commands was expected.',
    ])
  })

  test('should carry a behaviour to the command it names, and leave every other command to the approval', () => {
    const plan = parse(document(4, (draft) => { draft.commands.push(command('command.other', 'guren make:command Other')) }))
    expect([...behaviourReach(plan, ['AC-scheduled-1'])]).toEqual(['command.postsScheduled'])
    expect(planElementsWithoutBehaviour(plan)).toEqual([{ id: 'command.other', section: 'commands' }])
    expect(planLinks(plan)).toContainEqual({ from: 'AC-scheduled-1', to: 'command.postsScheduled', label: 'command' })
  })
})

describe('plan:behaviour-command and plan:command-expect', () => {
  test('should pass a success behaviour that runs a make:command call of the project root', () => {
    expect(findings(parse(document(4)))).toEqual([])
  })

  test('should fail a command the reader cannot run a test against, once for each command', () => {
    const plan = parse(document(4, (draft) => {
      draft.commands.push(command('command.model', 'guren make:model Tag'), command('command.module', 'guren make:command Bill --module billing'), command('command.help', 'guren make:command Help -c help'))
      draft.tasks[1].acceptance = [
        scheduled({ id: 'AC-scheduled-1', command: 'command.model', expect: {} }),
        scheduled({ id: 'AC-scheduled-2', command: 'command.model', expect: {} }),
        scheduled({ id: 'AC-scheduled-3', command: 'command.module', expect: {} }),
        scheduled({ id: 'AC-scheduled-4', command: 'command.help', expect: {} }),
      ]
    }))
    expect(findings(plan)).toEqual([
      ['plan:behaviour-command', 'fail', 'AC-scheduled-1', 'Behaviour "AC-scheduled-1" runs "command.model", which is not a `make:command` call, so the plan writes no console command a test could run.'],
      ['plan:behaviour-command', 'fail', 'AC-scheduled-3', 'Behaviour "AC-scheduled-3" runs "command.module", which writes the command into a module, whose kernel registration no reader follows yet.'],
      ['plan:behaviour-command', 'fail', 'AC-scheduled-4', 'Behaviour "AC-scheduled-4" runs the console command "help", which the kernel answers itself, so no generated command runs under that name.'],
    ])
  })

  test('should fail a console name two commands of the plan write', () => {
    const plan = parse(document(4, (draft) => { draft.commands.push(command('command.twin', 'guren make:command Other -c posts:scheduled')) }))
    expect(findings(plan)).toEqual([
      ['plan:behaviour-command', 'fail', 'AC-scheduled-1', 'Behaviour "AC-scheduled-1" runs the console command "posts:scheduled", which "command.twin" also writes; a kernel registers one command under a name.'],
    ])
  })

  test('should fail a second make:command call that writes the same class, or whose name cannot be read', () => {
    const plan = parse(document(4, (draft) => {
      draft.commands.push(
        command('command.sameClass', 'guren make:command PostsScheduledCommand --command posts:other --force'),
        command('command.unread', 'guren make:command Other --command posts:scheduled --force=true'),
        command('command.inModule', 'guren make:command PostsScheduled --module billing --command billing:scheduled'),
      )
    }))
    expect(findings(plan)).toEqual([
      ['plan:behaviour-command', 'fail', 'AC-scheduled-1', 'Behaviour "AC-scheduled-1" runs "command.postsScheduled", and "command.sameClass" writes the same class, PostsScheduledCommand, into the same file, so one call replaces the other\'s command or is refused.'],
      ['plan:behaviour-command', 'fail', 'AC-scheduled-1', 'Behaviour "AC-scheduled-1" runs the console command "posts:scheduled", and "command.unread" is a `make:command` call whose console name cannot be read, so nothing says it writes another one.'],
    ])
  })

  test('should leave a command the allowlist refuses to plan:command', () => {
    const plan = parse(document(4, (draft) => { draft.commands[0].command = 'guren db:migrate' }))
    expect(findings(plan)).toEqual([])
    expect(validatePlan(plan, planAppState()).some((result) => result.key === 'plan:command' && result.status === 'fail')).toBe(true)
  })

  test('should fail a kind that describes a request, and what only a request states', () => {
    const plan = parse(document(4, (draft) => {
      draft.tasks[1].acceptance[0] = scheduled({ kind: 'validation', input: [{ name: 'days', json: '7' }], expect: { status: 200, errors: ['days'], exitCode: 1 } })
    }))
    expect(findings(plan)).toEqual([
      ['plan:command-expect', 'fail', 'AC-scheduled-1', 'Behaviour "AC-scheduled-1" runs a console command and states expect.status, expect.errors, input, which only a request has.'],
      ['plan:behaviour-command', 'fail', 'AC-scheduled-1', 'Behaviour "AC-scheduled-1" runs a console command and is of kind "validation", which describes a request; a command behaviour is "success" or "state".'],
    ])
  })

  test('should fail a command behaviour marked alreadyHolds, since the plan generates the command', () => {
    const plan = parse(document(4, (draft) => { draft.tasks[1].acceptance[0].alreadyHolds = true }))
    expect(findings(plan)).toEqual([
      ['plan:behaviour-command', 'fail', 'AC-scheduled-1', 'Behaviour "AC-scheduled-1" is marked "alreadyHolds" and runs a console command the plan itself generates, which nothing can run before that work.'],
    ])
  })

  test('should fail an exit code on a behaviour that requests a route', () => {
    const plan = parse(document(4, (draft) => { draft.tasks[0].acceptance[0].expect.exitCode = 0 }))
    expect(findings(plan)).toEqual([
      ['plan:command-expect', 'fail', 'AC-comments-1', 'Behaviour "AC-comments-1" expects an exit code, which only a console command has; it requests a route.'],
    ])
  })

  test('should say every finding in Japanese too', () => {
    const plan = parse(document(4, (draft) => {
      draft.tasks[0].acceptance[0].expect.exitCode = 0
      draft.tasks[1].acceptance[0] = scheduled({ kind: 'forbidden', given: [], expect: { status: 403, order: { rows: { json: 'data' }, by: ORDER.by } } })
    }))
    const results = validatePlan(plan, planAppState()).filter((result) => KEYS.includes(result.key))
    expect(results.map((result) => result.key).sort()).toEqual(['plan:behaviour-command', 'plan:command-expect', 'plan:command-expect', 'plan:order-given', 'plan:order-rows'])
    expect(results.every((result) => result.translations?.ja?.message)).toBe(true)
  })
})

describe('plan:order-rows and plan:order-given', () => {
  // The fixture's first behaviour answers 302, which carries no rows: these read a 200.
  const routed = (index: number, expect: Record<string, unknown>): PlanDraft =>
    parse(document(4, (draft) => { Object.assign(draft.tasks[0].acceptance[index].expect, { status: 200 }, expect) }))
  const byId = [{ key: 'id', direction: 'asc' }]

  test('should fail an order on a status that forbids a body, and warn beside a redirect, another 3xx or validation errors', () => {
    const on = (index: number): Array<[string, string]> => findings(parse(document(4, (draft) => {
      draft.tasks[0].acceptance[index].expect.order = { rows: { json: 'data' }, by: byId }
    }))).map((entry) => [entry[1], entry[3]])
    expect(on(0)).toEqual([['warn', 'Behaviour "AC-comments-1" expects an order and the status 302, whose response seldom carries rows; its test passes only if that body holds them.']])
    expect(on(1)).toEqual([['warn', 'Behaviour "AC-comments-2" expects an order and validation errors (expect.errors); a validation failure answers { message, errors }, so its test passes only if the application renders rows beside them.']])
    expect(on(2)).toEqual([['warn', 'Behaviour "AC-comments-3" expects an order and a redirect, whose response seldom carries rows; its test passes only if the redirect\'s body holds them.']])
    expect(on(3)).toEqual([])
    for (const status of [204, 205, 304]) {
      expect(findings(routed(0, { status, order: { rows: { json: 'data' }, by: byId } })).map((entry) => [entry[1], entry[3]])).toEqual([
        ['fail', `Behaviour "AC-comments-1" expects an order and the status ${status}, whose response has no body.`],
      ])
    }
  })

  test('should pass a prop of the page a route behaviour expects, and a JSON path where it expects none', () => {
    expect(findings(routed(0, { inertia: 'view.posts.show', order: { rows: { prop: 'comments.data' }, by: byId } }))).toEqual([])
    expect(findings(routed(0, { order: { rows: { json: 'data' }, by: byId } }))).toEqual([])
  })

  test('should fail rows read from where the behaviour\'s target does not put them', () => {
    expect(findings(routed(0, { order: ORDER })).map((entry) => entry[3])).toEqual([
      'Behaviour "AC-comments-1" reads its rows from printed lines, which only a console command writes; it requests a route.',
    ])
    expect(findings(routed(0, { order: { rows: { prop: 'comments' }, by: byId } })).map((entry) => entry[3])).toEqual([
      'Behaviour "AC-comments-1" reads its rows from the prop "comments" and expects no page (expect.inertia), so nothing says which page holds it.',
    ])
    expect(findings(routed(0, { inertia: 'view.posts.show', order: { rows: { prop: 'replies.items' }, by: byId } })).map((entry) => entry[3])).toEqual([
      'Behaviour "AC-comments-1" reads its rows from the prop "replies.items", and the page "posts/Show" declares no prop "replies".',
    ])
    expect(findings(routed(0, { inertia: 'view.posts.show', order: { rows: { json: '' }, by: byId } })).map((entry) => entry[3])).toEqual([
      'Behaviour "AC-comments-1" reads its rows from a JSON body and expects a page (expect.inertia), whose rows are a prop.',
    ])
    const onCommand = parse(document(4, (draft) => { draft.tasks[1].acceptance[0].expect.order = { rows: { json: 'data' }, by: byId } }))
    expect(findings(onCommand).map((entry) => entry[3])).toEqual(['Behaviour "AC-scheduled-1" reads its rows from a JSON body, and a console command answers with printed lines.'])
    const propOnCommand = parse(document(4, (draft) => { draft.tasks[1].acceptance[0].expect.order = { rows: { prop: 'posts' }, by: byId } }))
    expect(findings(propOnCommand).map((entry) => entry[3])).toEqual(['Behaviour "AC-scheduled-1" reads its rows from the prop "posts", and a console command answers with printed lines.'])
  })

  test('should fail a key outside the fields, and a key or a field named twice', () => {
    const plan = parse(document(4, (draft) => {
      draft.tasks[1].acceptance[0].expect.order = {
        rows: { lines: { separator: 'tab', fields: ['id', 'id'] } },
        by: [{ key: 'at', direction: 'asc' }, { key: 'id', direction: 'asc' }, { key: 'id', direction: 'desc' }],
      }
    }))
    expect(findings(plan).map((entry) => entry[3])).toEqual([
      'Behaviour "AC-scheduled-1" names the field "id" twice in its lines.',
      'Behaviour "AC-scheduled-1" orders by "at", which is not one of the fields of its lines (id, id).',
      'Behaviour "AC-scheduled-1" orders by "id" twice.',
    ])
  })

  test('should warn on an order with no given, which no rows could break', () => {
    const plan = parse(document(4, (draft) => { draft.tasks[1].acceptance[0].given = [] }))
    expect(findings(plan)).toEqual([
      ['plan:order-given', 'warn', 'AC-scheduled-1', 'Behaviour "AC-scheduled-1" expects an order and gives no rows; a test passes an order only on rows that could have broken it.'],
    ])
  })

  test('should judge the seeded rows of a command whose task names no model, by the one model whose rows state the order\'s keys', () => {
    const post = (as: string, at: string): Record<string, unknown> => ({ as, model: 'model.post', values: [{ name: 'title', json: `"${as}"` }, { name: 'publishedAt', json: `"${at}"` }] })
    const note = { as: 'note', model: 'model.comment', values: [{ name: 'body', json: '"Hello"' }] }
    const seeded = (seed: Array<Record<string, unknown>>): Array<[string, string]> => findings(parse(document(7, (draft) => {
      draft.tasks[1].entity = 'Scheduled posts'
      Object.assign(draft.tasks[1].acceptance[0], { given: [], seed })
    }))).filter(([key]) => key === 'plan:order-given').map((entry) => [entry[1], entry[3]])

    expect(seeded([note, post('later', '2099-01-03T09:00:00.000Z'), post('soonerA', '2099-01-02T09:00:00.000Z'), post('soonerB', '2099-01-02T09:00:00.000Z')])).toEqual([])
    expect(seeded([note, post('sooner', '2099-01-02T09:00:00.000Z'), post('later', '2099-01-03T09:00:00.000Z')])).toContainEqual(
      ['warn', 'Behaviour "AC-scheduled-1" seeds the rows of the ordered model already in the expected order, so its test passes with the sort removed.'],
    )
    // No model's rows state publishedAt, so the seed cannot be placed against the order, and it counts as setup.
    expect(seeded([note])).toEqual([])
  })
})

describe('the tests step of a command behaviour', () => {
  test('should leave a behaviour no test file carries to the run, which reports it pending', () => {
    const scan = { cases: new Map(), opaqueTitles: [], bodiless: new Map(), unparsed: [] }
    expect(behaviourRequestsHold(judgeBehaviourRequests(parse(document(4)), ['AC-scheduled-1'], scan, new Map()))).toBe(true)
  })

  test('should chain the order of a route behaviour on its request', () => {
    const plan = parsePlanDocument(approvedAgainst(document(4, (draft) => {
      Object.assign(draft.tasks[0].acceptance[0].expect, { inertia: 'view.posts.show', order: { rows: { prop: 'comments' }, by: [{ key: 'id', direction: 'asc' }] } })
    })))
    const derivation = derivePlanTasks(plan)
    const found = listPlanSteps(derivation).find(({ step }) => step.kind === 'tests' && step.acceptanceIds.includes('AC-comments-1'))!
    const output = emitPlanTests(plan, derivation, found.task, found.step, { slug: 'comments', planFile: 'comments.plan.json' }, { entry: 'src/app.ts', modelFiles: { Comment: 'app/Models/Comment.ts', Post: 'app/Models/Post.ts' } })
    expect(output.unwritten.map((entry) => entry.detail)).not.toContain('order')
    expect(output.file.contents).toContain(".assertOrdered({ rows: { prop: 'comments' }, by: [{ key: 'id', direction: 'asc' }] })")
  })

  test('should leave the run unwritten for an application whose src/console.ts exports no kernel, with no request client', () => {
    const plan = parsePlanDocument(approvedAgainst(document(4)))
    const derivation = derivePlanTasks(plan)
    const found = listPlanSteps(derivation).find(({ step }) => step.kind === 'tests' && step.acceptanceIds.includes('AC-scheduled-1'))!
    const output = emitPlanTests(plan, derivation, found.task, found.step, { slug: 'comments', planFile: 'comments.plan.json' }, { entry: 'src/app.ts', modelFiles: { Comment: 'app/Models/Comment.ts', Post: 'app/Models/Post.ts' } })
    const reason = 'the application has no src/console.ts that parses and exports the console kernel as kernel: run it through TestApp.console() and assert what the behaviour expects'
    expect(output.unwritten).toEqual([{ element: 'AC-scheduled-1', detail: 'command posts:scheduled', reason }])
    expect(output.file.contents).toContain(`  test('[AC-scheduled-1] posts:scheduled prints the scheduled posts soonest first.', async () => {\n    given('three scheduled posts, inserted latest first')\n    unwritten('command posts:scheduled: ${reason}')\n  })`)
    expect(output.file.contents).not.toContain('function client(')
    expect(output.mayPassNow).toEqual([])
  })

  test('should still write the request client for a step that requests a route', () => {
    const plan = parsePlanDocument(approvedAgainst(document(4)))
    const derivation = derivePlanTasks(plan)
    const found = listPlanSteps(derivation).find(({ step }) => step.kind === 'tests' && step.acceptanceIds.includes('AC-comments-1'))!
    const output = emitPlanTests(plan, derivation, found.task, found.step, { slug: 'comments', planFile: 'comments.plan.json' }, { entry: 'src/app.ts', modelFiles: { Comment: 'app/Models/Comment.ts', Post: 'app/Models/Post.ts' } })
    expect(output.file.contents).toContain('async function client(actor?: object): Promise<TestApp> {')
  })
})
