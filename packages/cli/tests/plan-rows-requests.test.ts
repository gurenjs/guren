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

const FILE = 'tests/comments.test.ts'
const HEAD = "import { test } from 'bun:test'\nimport { TestApp } from '@guren/testing'\nimport application from '../src/app'\nimport kernel from '../src/console'\n\nconst app = TestApp.fromApp(application)\n"
/** The line a test written right after {@link HEAD} opens on; its body starts on the next. */
const FIRST = HEAD.split('\n').length
const STORE = 'POST /posts/:postId/comments'
const POST = 'await app.post(`/posts/${1}/comments`, { body: \'hi\' })'
const NONE = { misses: [], unreadable: [], unasserted: [], unreadAssertions: [], unrun: [], unreadRuns: [], unordered: [], unreadOrders: [], unlisted: [], unreadRows: [] }
const value = (name: string, json: string): { name: string; json: string } => ({ name, json })

/** The two rows `AC-comments-1` expects, as `assertRows()` takes them. */
const LISTED = "{ rows: { json: 'data' }, has: { body: 'hi', 'author.name': 'Ada' } }"
const HIDDEN = "{ rows: { json: 'data' }, missing: { hidden: true, score: -1, note: null } }"
const LINES = "{ rows: { lines: { separator: 'tab', fields: ['id', 'title'] } }, missing: { title: 'Draft' } }"

/** The comments fixture at version 6, `AC-comments-1` expecting two rows of its JSON body, and a command behaviour expecting a row of its lines left out. */
function plan(edit: (document: Record<string, any>) => void = () => {}): PlanDraft {
  const document = { ...structuredClone(loadCommentsPlan()), planVersion: 6 } as Record<string, any>
  document.tasks[0].acceptance[0].expect.rows = [
    { rows: { json: 'data' }, has: [value('body', '"hi"'), value('author.name', '"Ada"')] },
    { rows: { json: 'data' }, missing: [value('hidden', 'true'), value('score', '-1'), value('note', 'null')] },
  ]
  document.commands = [{ id: 'command.postsScheduled', command: 'guren make:command PostsScheduled --command posts:scheduled', reason: 'ops list them' }]
  document.tasks.push({
    id: 'task.scheduled',
    entity: 'Post',
    summary: 'List the scheduled posts.',
    covers: [],
    acceptance: [
      {
        id: 'AC-scheduled-1',
        description: 'posts:scheduled leaves out a draft.',
        kind: 'success',
        actor: 'ops',
        command: 'command.postsScheduled',
        given: ['a scheduled post and a draft'],
        expect: { exitCode: 0, rows: [{ rows: { lines: { separator: 'tab', fields: ['id', 'title'] } }, missing: [value('title', '"Draft"')] }] },
      },
    ],
  })
  edit(document)
  return PlanDraftSchema.parse(document)
}

async function judge(source: string, ids: string[], against: PlanDraft = plan()): Promise<BehaviourRequestFindings> {
  counter += 1
  const dir = join(ROOT, `app-${counter}`)
  await writeWorkspaceFiles(dir, { [FILE]: `${HEAD}${source}` })
  const wanted = new Set(ids)
  const carriers = await readBracketedTokenFiles(dir, [join(dir, FILE)], (token) => wanted.has(token))
  return readBehaviourRequests(dir, against, ids, { files: [FILE], carriers })
}

const route = (body: string): Promise<BehaviourRequestFindings> => judge(`test('[AC-comments-1] comments', async () => {\n${body}\n})\n`, ['AC-comments-1'])
const command = (body: string): Promise<BehaviourRequestFindings> => judge(`test('[AC-scheduled-1] lists them', async () => {\n${body}\n})\n`, ['AC-scheduled-1'])

beforeAll(async () => {
  ROOT = await mkdtemp(join(tmpdir(), 'guren-rows-requests-'))
})

afterAll(async () => {
  await rm(ROOT, { recursive: true, force: true })
})

describe('a behaviour that expects rows (RFC 0047 §3)', () => {
  test('should pass one assertRows() per entry on the planned request, chained or through a const, with booleans, null and negative numbers', async () => {
    expect(await route(`  ${POST}.assertCreated().assertRows(${LISTED}).assertRows(${HIDDEN})`)).toEqual(NONE)
    expect(await route(`  const response = ${POST}\n  await response.assertRows(${HIDDEN})\n  await response.assertRows(${LISTED})`)).toEqual(NONE)
  })

  test('should read a literal whatever the order of its keys', async () => {
    const reordered = "{ has: { 'author.name': 'Ada', body: 'hi' }, rows: { json: 'data' } } as const"
    expect(await route(`  ${POST}.assertRows(${reordered}).assertRows(${HIDDEN})`)).toEqual(NONE)
  })

  test('should fail an entry no assertRows() states, naming the literal it expects', async () => {
    const missing = await route(`  ${POST}.assertRows(${LISTED})`)
    const other = await route(`  ${POST}.assertRows(${LISTED}).assertRows(${HIDDEN.replace('-1', '1')})`)
    const said = `[AC-comments-1] no test carrying it asserts expect.rows[1] on ${STORE} with assertRows({"rows":{"json":"data"},"missing":{"hidden":true,"score":-1,"note":null}})`

    expect(missing.unlisted).toEqual([`${said}: ${FILE}:${FIRST + 1} assertRows(…) states other rows`])
    expect(other.unlisted).toEqual([`${said}: ${FILE}:${FIRST + 1} assertRows(…) states other rows`])
    expect(behaviourRequestFailure(missing)?.reason).toBe('a behaviour\'s test does not assert the rows the behaviour expects on the result of its request or command')
    expect({ ...missing, unlisted: [] }).toEqual(NONE)
  })

  test('should fail rows asserted on another request', async () => {
    const result = await route(`  ${POST}.assertCreated()\n  await app.get('/posts').assertRows(${LISTED}).assertRows(${HIDDEN})`)
    expect(result.unlisted).toHaveLength(2)
    expect(result.unlisted[0]).toStartWith(`[AC-comments-1] no test carrying it asserts expect.rows[0] on ${STORE} with assertRows(`)
    expect(result.unlisted[0]).toEndWith(`: ${FILE}:${FIRST + 2} assertRows(…) is on GET /posts`)
  })

  test('should report an argument outside the literal grammar as unread', async () => {
    const named = await route(`  const listed = ${LISTED}\n  ${POST}.assertRows(listed).assertRows(${HIDDEN})`)
    const proto = await route(`  ${POST}.assertRows(${LISTED}).assertRows({ rows: { json: 'data' }, missing: { __proto__: 1 } })`)
    const reason = '(its argument is not a literal of strings, numbers, booleans, null, arrays and objects)'

    expect(named.unreadRows).toEqual([`[AC-comments-1] cannot tell whether its test asserts expect.rows[0] on ${STORE}: ${FILE}:${FIRST + 2} assertRows(…) ${reason}`])
    expect(proto.unreadRows).toEqual([`[AC-comments-1] cannot tell whether its test asserts expect.rows[1] on ${STORE}: ${FILE}:${FIRST + 1} assertRows(…) ${reason}`])
    expect(behaviourRequestFailure(named)?.reason).toBe('a behaviour\'s test asserts rows in a way this check cannot read: spell the assertRows() argument as a literal, on the awaited call or a const bound to it')
    expect(named.unlisted).toEqual([])
  })

  test('should read a numeric key as its string, and a computed string key as an own property', async () => {
    const against = plan((document) => {
      document.tasks[0].acceptance[0].expect.rows = [{ rows: { json: 'data' }, has: [value('1', '"Ada"'), value('meta', '{"__proto__":1}')] }]
    })
    const source = `test('[AC-comments-1] comments', async () => {\n  ${POST}.assertRows({ rows: { json: 'data' }, has: { 1: 'Ada', meta: { ['__proto__']: 1 } } })\n})\n`
    expect(await judge(source, ['AC-comments-1'], against)).toEqual(NONE)
  })

  test('should hold a command behaviour to an assertRows() on its console() result', async () => {
    expect(await command(`  const result = await app.console(kernel, 'posts:scheduled')\n  result.assertExitCode(0).assertRows(${LINES})`)).toEqual(NONE)
    expect((await command("  ;(await app.console(kernel, 'posts:scheduled')).assertExitCode(0)")).unlisted).toEqual([
      `[AC-scheduled-1] no test carrying it asserts expect.rows[0] on console('posts:scheduled') with assertRows({"rows":{"lines":{"separator":"tab","fields":["id","title"]}},"missing":{"title":"Draft"}})`,
    ])
  })
})
