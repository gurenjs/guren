import { describe, expect, test } from 'bun:test'

import { createDevCenterHandler } from '../src/dev-center'
import { createLineHandler, LINE_STATS_UNCOUNTED } from '../src/dev-center-line'
import type { InboxReport } from '../src/dev-center-inbox'
import type { InboxRemoteReport } from '../src/dev-center-remote'
import type { FactoryStatusReport } from '../src/factory-status'
import { formatInboxLine, inboxSummary } from '../src/inbox-line'

const report: FactoryStatusReport = {
  reportVersion: 1,
  stages: [
    { stage: 'intake', status: 'ready', read: ['.github/ISSUE_TEMPLATE/{feature,defect}.{md,yml,yaml}'], detail: 'the feature and defect issue templates exist' },
    { stage: 'verify', status: 'missing', read: ['.github/workflows/'], detail: 'no enabled workflow step runs change:evidence or the gate', fix: 'bunx guren add review' },
  ],
}

const local = (count: number): InboxReport => ({ schemaVersion: 1, items: Array.from({ length: count }, (_, index) => ({ kind: 'plan-review' as const, title: `Plan ${index}`, detail: '' })), withAgent: [], unread: [] })
const remote = (count: number): InboxRemoteReport => ({ schemaVersion: 1, status: 'read', items: Array.from({ length: count }, (_, index) => ({ kind: 'held-change' as const, title: `#${index}`, detail: '' })), withAgent: [], flowing: [], pending: [], unread: [] })

describe('the line page (RFC 0040 §12)', () => {
  test('should serve every stage of factory:status with what it read and its fix, and say the numbers are not counted', async () => {
    const line = createLineHandler('/app', async () => report)
    const body = await (await line(new Request('http://127.0.0.1/_guren/line.json'))).json()

    expect(body).toEqual({ schemaVersion: 1, status: report, stats: { counted: false, reason: LINE_STATS_UNCOUNTED } })
  })

  test('should share one read among tabs, and answer reading while it outlasts a request', async () => {
    let reads = 0
    let release: () => void = () => {}
    const gate = new Promise<void>((done) => { release = done })
    const line = createLineHandler('/app', async () => { reads++; await gate; return report }, Date.now, 20)
    const read = async () => (await line(new Request('http://127.0.0.1/_guren/line.json'))).json()

    expect(await read()).toEqual({ schemaVersion: 1, status: 'reading' })
    expect(await read()).toEqual({ schemaVersion: 1, status: 'reading' })
    release()
    await Bun.sleep(50)
    expect(await read()).toMatchObject({ status: report })
    expect(reads).toBe(1)
  })

  test('should serve the page and its JSON through the Dev Center', async () => {
    const handler = createDevCenterHandler({ cwd: '/app', line: async () => report })

    expect((await handler.fetch(new Request('http://127.0.0.1/_guren/line'))).headers.get('content-type')).toContain('text/html')
    expect(await (await handler.fetch(new Request('http://127.0.0.1/_guren/line.json'))).json()).toMatchObject({ status: report })
  })
})

describe('guren inbox (RFC 0040 §12, the hand-off line)', () => {
  test('should count the local inbox and give the Dev Center\'s address, saying pull requests are counted with --remote', async () => {
    const summary = await inboxSummary('/app', { local: async () => local(2), ensure: async () => ({ url: 'http://127.0.0.1:4100/_guren' }) })

    expect(summary).toEqual({ waiting: 2, local: 2, remote: { read: false, reason: 'pull requests and issues are counted with --remote' }, devCenter: { url: 'http://127.0.0.1:4100/_guren' } })
    expect(formatInboxLine(summary)).toBe('Inbox: 2 waiting on a person: http://127.0.0.1:4100/_guren (pull requests and issues are counted with --remote)')
  })

  test('should add the pull requests and issues with --remote, or say why they were not read', async () => {
    const ensure = async () => ({ url: 'http://127.0.0.1:4100/_guren' })
    const read = await inboxSummary('/app', { remote: true, local: async () => local(1), pulls: async () => remote(3), ensure })
    expect(formatInboxLine(read)).toBe('Inbox: 4 waiting on a person: http://127.0.0.1:4100/_guren')

    const unavailable = await inboxSummary('/app', { remote: true, local: async () => local(1), pulls: async () => ({ ...remote(0), status: 'unavailable', reason: 'gh could not name the repository' }), ensure })
    expect(formatInboxLine(unavailable)).toBe('Inbox: 1 waiting on a person: http://127.0.0.1:4100/_guren (gh could not name the repository)')
  })

  test('should still count when the Dev Center does not start, and say why', async () => {
    const summary = await inboxSummary('/app', { local: async () => local(0), ensure: async () => { throw new Error('the Dev Center exited with code 1\nstack') } })

    expect(formatInboxLine(summary)).toBe('Inbox: 0 waiting on a person (the Dev Center did not start: the Dev Center exited with code 1) (pull requests and issues are counted with --remote)')
  })
})
