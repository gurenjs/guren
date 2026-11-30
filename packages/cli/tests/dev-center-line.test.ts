import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { createDevCenterHandler } from '../src/dev-center'
import { createFactoryRead, createLineHandler, LINE_STATS_UNCOUNTED } from '../src/dev-center-line'
import type { InboxLineReport, InboxReport } from '../src/dev-center-inbox'
import type { InboxRemoteReport } from '../src/dev-center-remote'
import type { FactoryStatusReport } from '../src/factory-status'
import { devCenterWithheld, formatInboxLine, inboxSummary } from '../src/inbox-line'
import { createTempRoot } from './helpers'

let root: string

beforeAll(async () => {
  root = await createTempRoot('guren-dev-center-line-')
  await mkdir(join(root, 'app'), { recursive: true })
  await writeFile(join(root, 'app/package.json'), '{}')
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

const report: FactoryStatusReport = {
  reportVersion: 1,
  stages: [
    { stage: 'intake', status: 'ready', read: ['.github/ISSUE_TEMPLATE/{feature,defect}.{md,yml,yaml}'], detail: 'the feature and defect issue templates exist' },
    { stage: 'verify', status: 'missing', read: ['.github/workflows/'], detail: 'no enabled workflow step runs change:evidence or the gate', fix: 'bunx guren add review' },
  ],
}

const local = (count: number, unread: string[] = []): InboxReport => ({ schemaVersion: 1, items: Array.from({ length: count }, (_, index) => ({ kind: 'plan-review' as const, title: `Plan ${index}`, detail: '' })), withAgent: [], unread })
const line = (count: number): InboxLineReport => ({ schemaVersion: 1, items: Array.from({ length: count }, (_, index) => ({ kind: 'line' as const, title: `Line ${index}`, detail: '' })), unread: [] })
const remote = (count: number, unread: string[] = []): InboxRemoteReport => ({ schemaVersion: 1, status: 'read', items: Array.from({ length: count }, (_, index) => ({ kind: 'held-change' as const, title: `#${index}`, detail: '' })), withAgent: [], flowing: [], pending: [], unread })
const ensure = async () => ({ url: 'http://127.0.0.1:4100/_guren' })
const quiet = { local: async () => local(0), line: async () => line(0), ensure, env: {} }

describe('the line page (RFC 0040 §12)', () => {
  test('should serve every stage of factory:status with what it read, its fix and where to run it, and say the numbers are not counted', async () => {
    const handler = createLineHandler('/app', async () => report)
    const body = await (await handler(new Request('http://127.0.0.1/_guren/line.json'))).json()

    expect(body).toEqual({ schemaVersion: 1, root: '/app', status: report, stats: { counted: false, reason: LINE_STATS_UNCOUNTED } })
  })

  test('should share one read between the line page and the inbox, and answer reading while it outlasts a request', async () => {
    let reads = 0
    let release: () => void = () => {}
    const gate = new Promise<void>((done) => { release = done })
    const factory = createFactoryRead('/app', async () => { reads++; await gate; return report })
    const handler = createLineHandler('/app', factory, 20)
    const read = async () => (await handler(new Request('http://127.0.0.1/_guren/line.json'))).json()

    expect(await read()).toEqual({ schemaVersion: 1, status: 'reading' })
    const inboxSide = factory(false)
    release()
    await inboxSide
    expect(await read()).toMatchObject({ status: report })
    expect(reads).toBe(1)
  })

  test('should serve the page, its JSON and the inbox line items from one read through the Dev Center', async () => {
    let reads = 0
    const handler = createDevCenterHandler({ cwd: '/app', line: async () => { reads++; return report } })

    expect((await handler.fetch(new Request('http://127.0.0.1/_guren/line'))).headers.get('content-type')).toContain('text/html')
    expect(await (await handler.fetch(new Request('http://127.0.0.1/_guren/line.json'))).json()).toMatchObject({ status: report })
    expect(await (await handler.fetch(new Request('http://127.0.0.1/_guren/inbox/line.json'))).json()).toMatchObject({ items: [{ kind: 'line', title: 'Line: verify is missing' }] })
    expect(reads).toBe(1)
  })
})

describe('guren inbox (RFC 0040 §12, the hand-off line)', () => {
  test('should count what the Dev Center counts, the local items and the line\'s missing stages, with its address', async () => {
    const summary = await inboxSummary(join(root, 'app'), { ...quiet, local: async () => local(2), line: async () => line(1) })

    expect(summary).toMatchObject({ waiting: 3, local: 2, line: 1, devCenter: { url: 'http://127.0.0.1:4100/_guren' } })
    expect(formatInboxLine(summary)).toBe('Inbox: 3 waiting on a person: http://127.0.0.1:4100/_guren (pull requests and issues are counted with --remote)')
  })

  test('should add the pull requests and issues with --remote, and name what it could not read', async () => {
    const read = await inboxSummary(join(root, 'app'), { ...quiet, remote: true, local: async () => local(1), pulls: async () => remote(3, ['The open issues could not be listed: HTTP 502']) })
    expect(formatInboxLine(read)).toBe('Inbox: 4 waiting on a person: http://127.0.0.1:4100/_guren (not read: The open issues could not be listed: HTTP 502)')

    const unavailable = await inboxSummary(join(root, 'app'), { ...quiet, remote: true, pulls: async () => ({ ...remote(0), status: 'unavailable', reason: 'gh could not name the repository' }) })
    expect(formatInboxLine(unavailable)).toBe('Inbox: 0 waiting on a person: http://127.0.0.1:4100/_guren (gh could not name the repository)')

    const partly = await inboxSummary(join(root, 'app'), { ...quiet, local: async () => local(0, ['docs/plans/x would not list']), line: async () => { throw new Error('introspection timed out') } })
    expect(partly.unread).toEqual(['the line: introspection timed out', 'docs/plans/x would not list'])
  })

  test('should start no Dev Center in CI, under production or outside an application, and still count', async () => {
    let started = 0
    const counting = { ...quiet, ensure: async () => { started++; return { url: 'x' } } }

    expect(formatInboxLine(await inboxSummary(join(root, 'app'), { ...counting, env: { CI: 'true' } }))).toBe('Inbox: 0 waiting on a person (Dev Center: not started in CI, where no one could open it) (pull requests and issues are counted with --remote)')
    expect((await inboxSummary(join(root, 'app'), { ...counting, env: { NODE_ENV: 'production' } })).devCenter).toEqual({ unavailable: 'not started under NODE_ENV=production' })
    expect((await inboxSummary(root, counting)).devCenter).toEqual({ unavailable: 'not started: no package.json here, so this is no application' })
    expect(started).toBe(0)
    expect(devCenterWithheld(join(root, 'app'), { CI: 'false' })).toBeUndefined()
  })

  test('should still count when the Dev Center does not start, and say why', async () => {
    const summary = await inboxSummary(join(root, 'app'), { ...quiet, ensure: async () => { throw new Error('the Dev Center exited with code 1\nstack') } })

    expect(formatInboxLine(summary)).toBe('Inbox: 0 waiting on a person (Dev Center: did not start: the Dev Center exited with code 1) (pull requests and issues are counted with --remote)')
  })
})
