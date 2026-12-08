import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { readBracketedTokenFiles } from '../src/docs-acceptance'
import { behaviourRequestFailure, readBehaviourRequests, type BehaviourRequestFindings } from '../src/plan/behaviour-requests'
import { PlanDraftSchema, type PlanDraft } from '../src/plan/schema'
import { writeWorkspaceFiles } from './helpers'
import { loadCommentsPlan } from './plan-fixture'

let ROOT: string
let counter = 0

const FILE = 'tests/posts.test.ts'
const HEAD = "import { test } from 'bun:test'\nimport { TestApp } from '@guren/testing'\nimport application from '../src/app'\nimport kernel from '../src/console'\nimport { signedIn } from './support'\n\nconst app = TestApp.fromApp(application)\n"
/** The line a test written right after {@link HEAD} opens on; its body starts on the next. */
const FIRST = HEAD.split('\n').length
const LINES = "{ rows: { lines: { separator: 'tab', fields: ['id', 'title', 'publishedAt'] } }, by: [{ key: 'publishedAt', direction: 'asc' }, { key: 'id', direction: 'asc', as: 'number' }] }"
const JSON_ROWS = "{ rows: { json: 'data' }, by: [{ key: 'id', direction: 'asc' }] }"
const RUN = "console('posts:scheduled')"
const STORE = 'POST /posts/:postId/comments'
const NONE = { misses: [], unreadable: [], unasserted: [], unreadAssertions: [], unrun: [], unreadRuns: [], unordered: [], unreadOrders: [], unlisted: [], unreadRows: [] }

/** The comments fixture with a behaviour that runs `posts:scheduled` and expects an order of its lines, and an order on `AC-comments-1`. */
function plan(edit: (document: Record<string, any>) => void = () => {}): PlanDraft {
  const document = { ...structuredClone(loadCommentsPlan()), planVersion: 4 } as Record<string, any>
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
        given: ['three scheduled posts, inserted latest first'],
        expect: {
          exitCode: 0,
          order: { rows: { lines: { separator: 'tab', fields: ['id', 'title', 'publishedAt'] } }, by: [{ key: 'publishedAt', direction: 'asc' }, { key: 'id', direction: 'asc', as: 'number' }] },
        },
      },
    ],
  })
  document.tasks[0].acceptance[0].expect.order = { rows: { json: 'data' }, by: [{ key: 'id', direction: 'asc' }] }
  edit(document)
  return PlanDraftSchema.parse(document)
}

async function judge(source: string, ids: string[], against: PlanDraft = plan(), options: { sideEffects?: boolean } = {}): Promise<BehaviourRequestFindings> {
  counter += 1
  const dir = join(ROOT, `app-${counter}`)
  await writeWorkspaceFiles(dir, { [FILE]: `${HEAD}${source}` })
  const wanted = new Set(ids)
  const carriers = await readBracketedTokenFiles(dir, [join(dir, FILE)], (token) => wanted.has(token))
  return readBehaviourRequests(dir, against, ids, { files: [FILE], carriers }, options)
}

/** One case titled with the command behaviour's id. */
const command = (body: string, against?: PlanDraft): Promise<BehaviourRequestFindings> => judge(`test('[AC-scheduled-1] lists them', async () => {\n${body}\n})\n`, ['AC-scheduled-1'], against)
/** One case titled with the route behaviour's id. */
const route = (body: string, options?: { sideEffects?: boolean }): Promise<BehaviourRequestFindings> => judge(`test('[AC-comments-1] comments', async () => {\n${body}\n})\n`, ['AC-comments-1'], plan(), options)

beforeAll(async () => {
  ROOT = await mkdtemp(join(tmpdir(), 'guren-command-requests-'))
})

afterAll(async () => {
  await rm(ROOT, { recursive: true, force: true })
})

describe('a behaviour that runs a console command', () => {
  test('should pass a test that runs it by name and asserts its order on the result, chained or through a const', async () => {
    expect(await command(`  const result = await app.console(kernel, 'posts:scheduled', '--days=7')\n  result.assertExitCode(0).assertOrdered(${LINES})`)).toEqual(NONE)
    expect(await command(`  ;(await app.console(kernel, 'posts:scheduled')).assertOrdered(${LINES})`)).toEqual(NONE)
  })

  test('should read the literal whatever the order of its keys, through a type assertion', async () => {
    const reordered = "{ by: [{ direction: 'asc', key: 'publishedAt' }, { as: 'number', key: 'id', direction: 'asc' }], rows: { lines: { fields: ['id', 'title', 'publishedAt'], separator: 'tab' } } } as const"
    expect(await command(`  const result = await app.console(kernel, 'posts:scheduled')\n  result.assertOrdered(${reordered})`)).toEqual(NONE)
  })

  test('should fail a test that runs no command, or another one', async () => {
    const none = await command('  await app.get(\'/posts\').assertOk()')
    const other = await command("  await app.console(kernel, 'posts:due')")

    expect(none.unrun).toEqual([`[AC-scheduled-1] no test carrying it runs the console command posts:scheduled through TestApp.console(): ${FILE}:${FIRST} runs no console command`])
    expect(other.unrun).toEqual([`[AC-scheduled-1] no test carrying it runs the console command posts:scheduled through TestApp.console(): ${FILE}:${FIRST} runs console('posts:due')`])
    expect(behaviourRequestFailure(none)?.reason).toBe('a behaviour\'s test does not run the console command the behaviour names')
    expect({ ...none, unrun: [] }).toEqual(NONE)
  })

  test('should report a name the file does not spell, and a receiver it cannot follow, as unread', async () => {
    const dynamic = await command("  const name = ['posts', 'scheduled'].join(':')\n  await app.console(kernel, name)")
    const foreign = await command("  await signedIn().console(kernel, 'posts:scheduled')")

    expect(dynamic.unreadRuns).toEqual([`[AC-scheduled-1] cannot tell whether its test runs the console command posts:scheduled: ${FILE}:${FIRST + 2} console(<runtime>) (its command name is not a string literal)`])
    expect(foreign.unreadRuns).toEqual([`[AC-scheduled-1] cannot tell whether its test runs the console command posts:scheduled: ${FILE}:${FIRST + 1} ${RUN} (its receiver is what an imported helper returns)`])
    expect(behaviourRequestFailure(dynamic)?.reason).toBe('a behaviour\'s test runs its console command in a way this check cannot read: spell the name in the console() call on the TestApp')
    expect([dynamic.unrun, foreign.unrun]).toEqual([[], []])
  })

  test('should fail a test that runs it and asserts no order, another order, or the order of another run', async () => {
    const missing = await command("  ;(await app.console(kernel, 'posts:scheduled')).assertExitCode(0)")
    const reversed = LINES.replace("{ key: 'publishedAt', direction: 'asc' }, { key: 'id', direction: 'asc', as: 'number' }", "{ key: 'id', direction: 'asc', as: 'number' }, { key: 'publishedAt', direction: 'asc' }")
    const another = await command(`  const result = await app.console(kernel, 'posts:scheduled')\n  result.assertOrdered(${reversed})`)
    const elsewhere = await command(`  await app.console(kernel, 'posts:scheduled')\n  const due = await app.console(kernel, 'posts:due')\n  due.assertOrdered(${LINES})`)
    const said = `[AC-scheduled-1] no test carrying it asserts its order with assertOrdered() on the result of ${RUN}`

    expect(missing.unordered).toEqual([said])
    expect(another.unordered).toEqual([`${said}: ${FILE}:${FIRST + 2} assertOrdered(…) states another order`])
    expect(elsewhere.unordered).toEqual([`${said}: ${FILE}:${FIRST + 3} assertOrdered(…) is on console('posts:due')`])
    expect(behaviourRequestFailure(missing)?.reason).toBe('a behaviour\'s test does not assert the order the behaviour expects on the result of its request or command')
  })

  test('should report an argument outside the literal grammar, and a receiver it cannot bind, as unread', async () => {
    const named = await command(`  const order = ${LINES}\n  const result = await app.console(kernel, 'posts:scheduled')\n  result.assertOrdered(order)`)
    const spread = await command(`  const result = await app.console(kernel, 'posts:scheduled')\n  result.assertOrdered({ ...${LINES} })`)
    const reassigned = await command(`  let result = await app.console(kernel, 'posts:scheduled')\n  result.assertOrdered(${LINES})`)
    const where = `[AC-scheduled-1] cannot tell whether its test asserts its order on ${RUN}: ${FILE}`

    expect(named.unreadOrders).toEqual([`${where}:${FIRST + 3} assertOrdered(…) (its argument is not a literal of strings, numbers, arrays and objects)`])
    expect(spread.unreadOrders).toEqual([`${where}:${FIRST + 2} assertOrdered(…) (its argument is not a literal of strings, numbers, arrays and objects)`])
    expect(reassigned.unreadOrders).toEqual([`${where}:${FIRST + 2} assertOrdered(…) (its receiver is not a request or a console() call of the test, an assertion chained on one, nor a const bound to one)`])
    expect(behaviourRequestFailure(named)?.reason).toBe('a behaviour\'s test asserts an order in a way this check cannot read: spell the assertOrdered() argument as a literal, on the awaited call or a const bound to it')
    expect([named.unordered, spread.unordered, reassigned.unordered]).toEqual([[], [], []])
  })

  test('should bind a const to the declaration of its own test, not to one of the same name in another', async () => {
    const source = [
      "test('[AC-scheduled-1] lists them', async () => {",
      "  const result = await app.console(kernel, 'posts:scheduled')",
      '  result.assertExitCode(0)',
      '})',
      "test('lists what is due', async () => {",
      "  const result = await app.console(kernel, 'posts:due')",
      `  result.assertOrdered(${LINES})`,
      '})',
      '',
    ].join('\n')

    expect((await judge(source, ['AC-scheduled-1'])).unordered).toHaveLength(1)
  })

  test('should read a name by the block that binds it, and leave any binding but one const unread', async () => {
    const run = (name: string): string => `await app.console(kernel, '${name}')`
    const inner = await command(`  const result = ${run('posts:due')}\n  if (result.exitCode === 0) {\n    const result = ${run('posts:scheduled')}\n    result.assertExitCode(0)\n  }\n  result.assertOrdered(${LINES})`)
    const outer = await command(`  const result = ${run('posts:scheduled')}\n  {\n    const result = ${run('posts:due')}\n    result.assertExitCode(0)\n  }\n  result.assertOrdered(${LINES})`)
    const parameter = await command(`  const result = ${run('posts:scheduled')}\n  const due = ${run('posts:due')}\n  const check = (result: typeof due) => result.assertOrdered(${LINES})\n  check(due)`)
    const looped = await command(`  const result = ${run('posts:scheduled')}\n  for (const result of [${run('posts:due')}]) result.assertOrdered(${LINES})`)
    const unbound = '(its receiver is not a request or a console() call of the test, an assertion chained on one, nor a const bound to one)'

    expect(inner.unordered).toEqual([`[AC-scheduled-1] no test carrying it asserts its order with assertOrdered() on the result of ${RUN}: ${FILE}:${FIRST + 6} assertOrdered(…) is on console('posts:due')`])
    expect(outer).toEqual(NONE)
    expect(parameter.unreadOrders).toEqual([`[AC-scheduled-1] cannot tell whether its test asserts its order on ${RUN}: ${FILE}:${FIRST + 3} assertOrdered(…) ${unbound}`])
    expect(looped.unreadOrders).toEqual([`[AC-scheduled-1] cannot tell whether its test asserts its order on ${RUN}: ${FILE}:${FIRST + 2} assertOrdered(…) ${unbound}`])
  })

  test('should follow a result only through an await and an assertion chained on it', async () => {
    const swapped = await command(`  const result = await app.console(kernel, 'posts:scheduled').then(() => app.console(kernel, 'posts:due'))\n  result.assertOrdered(${LINES})`)

    expect(swapped.unreadOrders).toHaveLength(1)
    expect(swapped.unordered).toEqual([])
  })

  test('should not read a name a spread moves, nor tie an assertion to a call it cannot resolve', async () => {
    const spread = await command("  await app.console(...[kernel, 'posts:due'], 'posts:scheduled')")
    const beside = await command(`  await app.console(kernel, 'posts:scheduled'); (await signedIn().console(kernel, 'posts:scheduled')).assertOrdered(${LINES})`)

    expect(spread.unreadRuns).toEqual([`[AC-scheduled-1] cannot tell whether its test runs the console command posts:scheduled: ${FILE}:${FIRST + 1} console(<runtime>) (its arguments are spread, so the name has no fixed place)`])
    expect(beside.unreadOrders).toEqual([`[AC-scheduled-1] cannot tell whether its test asserts its order on ${RUN}: ${FILE}:${FIRST + 1} assertOrdered(…) (it is on a request or a console() call this reader cannot resolve)`])
  })

  test('should follow a helper of a name two suites declare only into the suite of the call', async () => {
    const suite = (name: string, title: string): string =>
      [`describe('${name}', () => {`, `  const run = async () => (await app.console(kernel, '${name}')).assertOrdered(${LINES})`, `  test('${title}', async () => {`, '    await run()', '  })', '})'].join('\n')
    const borrowed = await judge(`${suite('posts:due', '[AC-scheduled-1] lists them')}\n${suite('posts:scheduled', 'lists the rest')}\n`, ['AC-scheduled-1'])
    const own = await judge(`${suite('posts:due', 'lists what is due')}\n${suite('posts:scheduled', '[AC-scheduled-1] lists them')}\n`, ['AC-scheduled-1'])
    const shadowed = await judge("async function run() {\n  await app.console(kernel, 'posts:scheduled')\n}\ntest('[AC-scheduled-1] lists them', async () => {\n  const run = (): void => {}\n  run()\n})\n", ['AC-scheduled-1'])

    expect(borrowed.unrun).toEqual([`[AC-scheduled-1] no test carrying it runs the console command posts:scheduled through TestApp.console(): ${FILE}:${FIRST + 2} runs console('posts:due')`])
    expect({ ...borrowed, unrun: [] }).toEqual(NONE)
    expect(own).toEqual(NONE)
    expect(shadowed.unrun).toHaveLength(1)
  })

  test('should say so when the plan names no console command for it', async () => {
    const against = plan((document) => { document.commands[0].command = 'guren make:factory Post' })
    const result = await command("  await app.console(kernel, 'posts:scheduled')", against)

    expect(result.unreadRuns).toEqual(['[AC-scheduled-1] names command.postsScheduled, which is no make:command call of the plan that names a console command'])
  })
})

describe('a behaviour that requests a route and expects an order', () => {
  const POST = 'await app.post(`/posts/${1}/comments`, { body: \'hi\' })'

  test('should pass an assertion on the response of the planned request, chained or through a const', async () => {
    expect(await route(`  ${POST}.assertOk().assertOrdered(${JSON_ROWS})`)).toEqual(NONE)
    expect(await route(`  const response = ${POST}\n  await response.assertOrdered(${JSON_ROWS})`)).toEqual(NONE)
  })

  test('should fail an assertion made on the response of another request', async () => {
    const result = await route(`  ${POST}.assertOk()\n  await app.get('/posts').assertOrdered(${JSON_ROWS})`)

    expect(result.unordered).toEqual([`[AC-comments-1] no test carrying it asserts its order with assertOrdered() on the result of ${STORE}: ${FILE}:${FIRST + 2} assertOrdered(…) is on GET /posts`])
  })

  test('should hold the order in a tests:fail run too, which leaves only the side effects to the passing run', async () => {
    expect((await route(`  ${POST}.assertOk()`, { sideEffects: false })).unordered).toHaveLength(1)
  })

  test('should leave a behaviour that expects no order as it was', async () => {
    expect(await judge(`test('[AC-comments-2] comments', async () => {\n  ${POST}.assertOk()\n})\n`, ['AC-comments-2'])).toEqual(NONE)
  })
})
