import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { deflateRawSync } from 'node:zlib'

import { changePageEvidence } from '../src/change/evidence'
import { createDevCenterHandler } from '../src/dev-center'
import { createChangeHandler, readChange, viewOfEvidence, viewOfRecord, type ChangeReadOptions, type ChangeView } from '../src/dev-center-change'
import { inboxFromLocalChange } from '../src/dev-center-inbox'
import { readArtifactJson, zipEntry } from '../src/github-artifact'
import type { GhResult, GhRunner } from '../src/github-cli'
import { createTempRoot } from './helpers'

let root: string
let dirs = 0

beforeAll(async () => {
  root = await createTempRoot('guren-dev-center-change-')
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

const HEAD = 'a'.repeat(40)
const BASE = 'b'.repeat(40)
const MAIN = 'c'.repeat(40)
const ok = (value: unknown): GhResult => ({ ok: true, stdout: typeof value === 'string' ? value : JSON.stringify(value) })

const readingList = { schemaVersion: 1, head: HEAD, mergeBase: BASE, appPrefix: '', items: [{ lane: 'medium', category: 'source', codes: ['source-edited'], file: 'app/a.ts', question: 'Is this edit part of the work?', side: 'head', hunks: [{ start: 3, end: 4, span: 'A.index' }], notes: ['app/a.ts modified'] }], omittedItems: 0, leftOut: { facts: 1, files: 1 } }
const change = (extra: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  lane: { base: MAIN, mergeBase: BASE, head: HEAD, floor: 'medium', facts: [{ code: 'source-edited', lane: 'medium', files: ['app/a.ts'], message: 'app/a.ts modified' }] },
  gate: { ok: true, stages: [{ name: 'test', status: 'pass' }] },
  plans: { evidence: [{ file: 'docs/plans/x/plan.json', standing: 'approved', tasks: ['entity/x'], steps: [{ id: 'task/x/http', outcome: 'verified' }], redRuns: [{ id: 'AC-x-1', state: 'reproduced' }], open: [{ id: 'model.x', state: 'present' }] }] },
  browser: { configured: true, report: 'read', cases: { passed: 3, failed: 0, skipped: 0, fixme: 1, evil: 9 } },
  holds: [{ code: 'browser-uncovered', lane: 'medium', message: 'posts has no passing case' }],
  eligible: false,
  readingList,
  ...extra,
})
const record = { recordVersion: 1, base: MAIN, mergeBase: BASE, head: HEAD, floor: 'medium', facts: [{ code: 'source-edited', lane: 'medium', files: ['app/a.ts'], message: 'a message a record never shows' }], holds: [{ code: 'browser-uncovered', lane: 'medium', message: 'nor this' }], gate: { ok: true, stages: [] }, eligible: true }

async function checkout(files: Record<string, string> = {}): Promise<string> {
  const dir = join(root, `app-${dirs++}`)
  await mkdir(join(dir, '.guren/evidence'), { recursive: true })
  for (const [path, content] of Object.entries(files)) await writeFile(join(dir, path), content)
  return dir
}

const run = (id: number, conclusion: string | null, extra: Record<string, unknown> = {}) => ({ id, status: conclusion === null ? 'in_progress' : 'completed', conclusion, attempt: 1, pulls: [12], ...extra })

function fakeGh(world: { runs?: unknown[]; artifacts?: Record<string, unknown>; onBranch?: string[] }): ChangeReadOptions {
  const gh: GhRunner = async (args) => {
    if (args[0] === 'repo') return ok('https://github.com/acme/shop acme/shop main\n')
    if (args[0] === 'pr') return ok({ number: 12, title: 'Add notes', headRefOid: HEAD, baseRefName: 'main' })
    const path = args.find((arg) => arg.startsWith('repos/'))!
    if (path.includes('/actions/runs?')) return ok(world.runs ?? [])
    const base = path.split('/compare/')[1]!.split('...')[0]!
    return ok((world.onBranch ?? [MAIN]).includes(base) ? 'ahead' : 'diverged')
  }
  return { gh, readArtifact: async ({ runId, artifact }) => world.artifacts?.[`${runId}:${artifact}`] }
}

describe('the change page (RFC 0040 §12)', () => {
  test('should rebuild a change file field by field, the reading list first', () => {
    const view = viewOfEvidence('local', 'local', change())!

    expect(view).toMatchObject({ source: 'local', head: HEAD, mergeBase: BASE, floor: 'medium', eligible: false, holds: [{ code: 'browser-uncovered', message: 'posts has no passing case' }] })
    expect(view.readingList).toEqual(readingList as never)
    expect(view.plans).toEqual([{ file: 'docs/plans/x/plan.json', standing: 'approved', tasks: ['entity/x'], steps: [{ id: 'task/x/http', outcome: 'verified' }], redRuns: [{ id: 'AC-x-1', state: 'reproduced' }], open: ['model.x'] }])
    expect(view.browser).toEqual({ configured: true, report: 'read', cases: { passed: 3, failed: 0, skipped: 0, fixme: 1 } })
  })

  test('should read a reading list with a malformed item, a path out of the repository or an unknown deep field as unavailable or without it', () => {
    const unread = { unavailable: 'the reading list in this evidence did not read' }
    for (const item of [{ ...readingList.items[0], hunks: 'bad' }, { ...readingList.items[0], file: '../../other/repo' }, { file: 'app/a.ts' }]) {
      expect(viewOfEvidence('local', 'local', change({ readingList: { ...readingList, items: [item] } }))!.readingList).toEqual(unread)
    }
    let deep: unknown = 'end'
    for (let index = 0; index < 5000; index++) deep = { deep }
    const kept = viewOfEvidence('local', 'local', change({ readingList: { ...readingList, items: [{ ...readingList.items[0], extra: deep }] } }))!
    expect(() => JSON.stringify(kept)).not.toThrow()
    expect(JSON.stringify(kept)).not.toContain('"extra"')
    expect(viewOfEvidence('local', 'local', change({ lane: { ...change().lane, head: 'not-a-sha' } }))).toBeUndefined()
  })

  test('should read a record alone as codes and lanes, whatever messages it holds, and say why', () => {
    const view = viewOfRecord('12', record)!

    expect(view).toMatchObject({ source: 'record', floor: 'medium', holds: [{ code: 'browser-uncovered', lane: 'medium' }] })
    expect(JSON.stringify(view)).not.toContain('never shows')
    expect(JSON.stringify(view)).not.toContain('nor this')
    expect(view.readingList).toBeUndefined()
  })

  test('should upload a change file with no command output and no hold message', () => {
    const evidence = { lane: change().lane, gate: { ok: false, stages: [{ name: 'test', status: 'fail', findings: ['Authorization: Bearer abc.def'] }] }, holds: [{ code: 'gate-failed', lane: 'medium', message: 'token abc.def' }], eligible: false } as never
    const recorded = { base: MAIN, mergeBase: BASE, head: HEAD, plans: { evidence: [] }, browser: { configured: false, report: 'unavailable', cases: { passed: 0, failed: 0, skipped: 0, fixme: 0 } } } as never
    const page = JSON.stringify(changePageEvidence(evidence, recorded))

    expect(page).not.toContain('abc.def')
    expect(viewOfEvidence('12', 'change', JSON.parse(page))).toMatchObject({ gate: { ok: false, stages: [{ name: 'test', status: 'fail' }] }, holds: [{ code: 'gate-failed', lane: 'medium' }] })
  })

  test('should read this checkout\'s evidence as local, refuse a link to another, and name evidence written for another commit', async () => {
    const written = await checkout({ '.guren/evidence/evidence.json': JSON.stringify(change()), 'README.md': 'app\n' })
    for (const args of [['init', '-q'], ['-c', 'user.email=t@example.com', '-c', 'user.name=T', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'start']]) {
      expect(await Bun.spawn(['git', ...args], { cwd: written, stdout: 'ignore', stderr: 'ignore' }).exited).toBe(0)
    }
    const view = await readChange(written, 'local') as ChangeView
    expect(view).toMatchObject({ id: 'local', source: 'local', floor: 'medium', stale: true })
    expect(view.notes[0]).toContain('may describe a change no longer here')
    expect(inboxFromLocalChange(view)).toEqual({ items: [], withAgent: [] })

    const linked = await checkout()
    await symlink(join(written, '.guren/evidence/evidence.json'), join(linked, '.guren/evidence/evidence.json'))
    expect(await readChange(linked, 'local')).toMatchObject({ status: 'unavailable' })
    expect(await readChange(await checkout(), 'local')).toMatchObject({ status: 'unavailable' })
  })

  test('should read a pull request from its newest run\'s change, else its record, with links built from the repository', async () => {
    const fromChange = await readChange('/repo', '12', fakeGh({ runs: [run(7, 'success')], artifacts: { [`7:guren-change-${HEAD}`]: change() } })) as ChangeView
    expect(fromChange).toMatchObject({ id: '12', source: 'change', title: 'Add notes' })
    expect(fromChange.links).toEqual({ pull: 'https://github.com/acme/shop/pull/12', files: 'https://github.com/acme/shop/pull/12/files', blob: `https://github.com/acme/shop/blob/${HEAD}/`, baseBlob: `https://github.com/acme/shop/blob/${BASE}/` })

    const unusable = await readChange('/repo', '12', fakeGh({ runs: [run(7, 'success')], artifacts: { [`7:guren-change-${HEAD}`]: { schemaVersion: 2 }, [`7:guren-record-${HEAD}`]: record } }))
    expect(unusable).toMatchObject({ source: 'record', eligible: true })
  })

  test('should let the newest run of this pull request decide, never an older one or another pull request\'s', async () => {
    const failed = await readChange('/repo', '12', fakeGh({
      runs: [run(9, 'skipped'), run(8, 'failure', { attempt: 2 }), run(7, 'success')],
      artifacts: { [`8:guren-change-${HEAD}`]: change({ eligible: true }), [`7:guren-change-${HEAD}`]: change({ eligible: true }) },
    })) as ChangeView
    expect(failed.eligible).toBe(false)
    expect(failed.notes[0]).toContain('ended failure on attempt 2')

    const other = await readChange('/repo', '12', fakeGh({ runs: [run(9, null, { pulls: [13] }), run(7, 'success')], artifacts: { [`7:guren-change-${HEAD}`]: change() } }))
    expect(other).toMatchObject({ source: 'change' })

    expect(await readChange('/repo', '12', fakeGh({ runs: [run(8, 'failure')] }))).toMatchObject({ status: 'unavailable', links: { pull: 'https://github.com/acme/shop/pull/12' } })
    expect(await readChange('/repo', '12', fakeGh({ runs: [run(7, null)] }))).toMatchObject({ status: 'unavailable', reason: 'The change.yml run of #12 on its head is in_progress.' })
  })

  test('should refuse a change made against a base off the pull request\'s base branch, or naming none', async () => {
    const off = await readChange('/repo', '12', fakeGh({ onBranch: [], runs: [run(7, 'success')], artifacts: { [`7:guren-change-${HEAD}`]: change() } }))
    expect(off).toMatchObject({ status: 'unavailable', reason: 'The newest change.yml run of #12 judged a base that is not on main.' })
    const baseless = await readChange('/repo', '12', fakeGh({ runs: [run(7, 'success')], artifacts: { [`7:guren-change-${HEAD}`]: change({ lane: { ...change().lane, base: undefined } }) } }))
    expect(baseless).toMatchObject({ status: 'unavailable' })
  })

  test('should answer reading while a pull request read outlasts a request, then the change', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((done) => { release = done })
    const fake = fakeGh({ runs: [run(7, 'success')], artifacts: { [`7:guren-change-${HEAD}`]: change() } })
    const handler = createChangeHandler('/repo', { ...fake, gh: async (args, cwd) => { await gate; return fake.gh!(args, cwd) } }, Date.now, 20)
    const read = async () => (await handler('12', new Request('http://127.0.0.1/_guren/changes/12/change.json'))).json()

    expect(await read()).toEqual({ schemaVersion: 1, status: 'reading' })
    release()
    await Bun.sleep(100)
    expect(await read()).toMatchObject({ source: 'change' })
  })

  test('should list this checkout\'s change in the inbox only when it is current and not eligible for low, and a failed gate with the agent', () => {
    const held = viewOfEvidence('local', 'local', change())!
    const none = { items: [], withAgent: [] }
    expect(inboxFromLocalChange(held)).toEqual({ items: [{ kind: 'held-change', title: 'This checkout\'s last change:evidence', detail: 'Read it before it goes out: floor medium, held by browser-uncovered.', link: '/_guren/changes/local' }], withAgent: [] })
    expect(inboxFromLocalChange({ ...held, gate: { ok: false, stages: [] } })).toEqual({ items: [], withAgent: [{ kind: 'change-failed', title: 'This checkout\'s last change:evidence', detail: 'Its gate failed: the agent\'s to fix.', link: '/_guren/changes/local' }] })
    expect(inboxFromLocalChange({ ...held, eligible: true })).toEqual(none)
    expect(inboxFromLocalChange({ schemaVersion: 1, status: 'unavailable', reason: 'none' })).toEqual(none)
  })

  test('should serve the page and its JSON through the Dev Center, and no other id', async () => {
    const dir = await checkout({ '.guren/evidence/evidence.json': JSON.stringify(change()) })
    const handler = createDevCenterHandler({ cwd: dir })

    expect((await handler.fetch(new Request('http://127.0.0.1/_guren/changes/local'))).headers.get('content-type')).toContain('text/html')
    expect(await (await handler.fetch(new Request('http://127.0.0.1/_guren/changes/local/change.json'))).json()).toMatchObject({ source: 'local' })
    expect((await handler.fetch(new Request('http://127.0.0.1/_guren/changes/..%2Fsecret'))).status).toBe(404)
    expect((await handler.fetch(new Request('http://127.0.0.1/_guren/changes/0'))).status).toBe(404)
  })
})

/** A zip of `entries`, each stored (method 0) or deflated (8), as GitHub's artifact archives are written. */
function zip(entries: Array<{ name: string; data: Buffer; deflate?: boolean; size?: number }>): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const body = entry.deflate ? deflateRawSync(entry.data) : entry.data
    const name = Buffer.from(entry.name)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(entry.deflate ? 8 : 0, 8)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(entry.size ?? entry.data.length, 22)
    local.writeUInt16LE(name.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(entry.deflate ? 8 : 0, 10)
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(entry.size ?? entry.data.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(offset, 42)
    locals.push(local, name, body)
    centrals.push(central, name)
    offset += 30 + name.length + body.length
  }
  const directory = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}

describe('reading an artifact without extracting it', () => {
  test('should inflate only the named entry, up to the limit', () => {
    const archive = zip([{ name: 'other.bin', data: Buffer.alloc(10_000), deflate: true }, { name: 'change.json', data: Buffer.from('{"a":1}'), deflate: true }])

    expect(zipEntry(archive, 'change.json', 100)?.toString()).toBe('{"a":1}')
    expect(zipEntry(archive, 'missing.json', 100)).toBeUndefined()
    const bomb = zip([{ name: 'change.json', data: Buffer.alloc(1_000_000), deflate: true, size: 50 }])
    expect(zipEntry(bomb, 'change.json', 100)).toBeUndefined()
    expect(zipEntry(Buffer.from('not a zip'), 'change.json', 100)).toBeUndefined()
  })

  test('should refuse an artifact listed past the limit before downloading it', async () => {
    let downloaded = 0
    const repository = { host: 'github.com', name: 'acme/shop', defaultBranch: 'main', apiPath: 'repos/acme/shop' }
    const listing = (size: number): GhRunner => async () => ok(`41\t${size}\n`)
    const download = async (_path: string, _repo: unknown, file: string) => { downloaded++; await writeFile(file, zip([{ name: 'change.json', data: Buffer.from('{"ok":true}') }])); return true }

    expect(await readArtifactJson({ gh: listing(10_000_000), repository, runId: 7, artifact: 'guren-change-x', file: 'change.json', cwd: root, limit: 1000, download })).toBeUndefined()
    expect(downloaded).toBe(0)
    expect(await readArtifactJson({ gh: listing(100), repository, runId: 7, artifact: 'guren-change-x', file: 'change.json', cwd: root, limit: 1000, download })).toEqual({ ok: true })
  })
})
