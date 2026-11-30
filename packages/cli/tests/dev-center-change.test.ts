import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { createDevCenterHandler } from '../src/dev-center'
import { createChangeHandler, readChange, viewOfEvidence, viewOfRecord, type ChangeReadOptions, type ChangeView } from '../src/dev-center-change'
import { inboxFromLocalChange } from '../src/dev-center-inbox'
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
const evidence = (extra: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  lane: { base: MAIN, mergeBase: BASE, head: HEAD, floor: 'medium', facts: [{ code: 'source-edited', lane: 'medium', files: ['app/a.ts'], message: 'app/a.ts modified' }] },
  gate: { ok: true, stages: [{ name: 'test', status: 'pass' }] },
  plans: { evidence: [{ file: 'docs/plans/x/plan.json', standing: 'approved', tasks: ['entity/x'], steps: [{ id: 'task/x/http', outcome: 'verified' }], redRuns: [{ id: 'AC-x-1', state: 'reproduced' }], open: [{ id: 'model.x', state: 'present' }] }] },
  browser: { configured: true, report: 'read', cases: { passed: 3, failed: 0, skipped: 0, fixme: 1 } },
  holds: [{ code: 'browser-uncovered', lane: 'medium', message: 'posts has no passing case' }],
  eligible: false,
  readingList,
  ...extra,
})
const record = { recordVersion: 1, base: MAIN, mergeBase: BASE, head: HEAD, floor: 'medium', facts: [{ code: 'source-edited', lane: 'medium', files: ['app/a.ts'] }], holds: [{ code: 'browser-uncovered', lane: 'medium' }], gate: { ok: true, stages: [] }, eligible: false }

async function checkout(files: Record<string, string> = {}): Promise<string> {
  const dir = join(root, `app-${dirs++}`)
  await mkdir(join(dir, '.guren/evidence'), { recursive: true })
  for (const [path, content] of Object.entries(files)) await writeFile(join(dir, path), content)
  return dir
}

function fakeGh(world: { runs?: unknown[]; artifacts?: Record<string, unknown>; onBranch?: string[] }): ChangeReadOptions {
  const gh: GhRunner = async (args) => {
    if (args[0] === 'repo') return ok('https://github.com/acme/shop acme/shop main\n')
    if (args[0] === 'pr') return ok({ number: 12, title: 'Add notes', headRefOid: HEAD, baseRefName: 'main' })
    if (args[0] === 'run') return ok(world.runs ?? [])
    const path = args.find((arg) => arg.includes('/compare/'))!
    const base = path.split('/compare/')[1]!.split('...')[0]!
    return ok((world.onBranch ?? [MAIN]).includes(base) ? 'ahead' : 'diverged')
  }
  return { gh, readArtifact: async (_gh, _repo, runId, artifact) => world.artifacts?.[`${runId}:${artifact}`] }
}

describe('the change page (RFC 0040 §12)', () => {
  test('should read an evidence file into the view, the reading list first and every field checked', () => {
    const view = viewOfEvidence('local', 'local', evidence())!

    expect(view).toMatchObject({ source: 'local', head: HEAD, mergeBase: BASE, floor: 'medium', eligible: false, holds: [{ code: 'browser-uncovered', message: 'posts has no passing case' }] })
    expect(view.readingList).toEqual(readingList as never)
    expect(view.facts).toEqual([{ code: 'source-edited', lane: 'medium', files: ['app/a.ts'], message: 'app/a.ts modified' }])
    expect(view.plans).toEqual([{ file: 'docs/plans/x/plan.json', standing: 'approved', tasks: ['entity/x'], steps: [{ id: 'task/x/http', outcome: 'verified' }], redRuns: [{ id: 'AC-x-1', state: 'reproduced' }], open: ['model.x'] }])
    expect(view.browser).toEqual({ configured: true, report: 'read', cases: { passed: 3, failed: 0, skipped: 0, fixme: 1 } })

    const broken = viewOfEvidence('local', 'local', evidence({ readingList: { ...readingList, items: [{ file: 'app/a.ts' }] }, lane: { ...evidence().lane, floor: 'urgent', head: 'not-a-sha' } }))!
    expect(broken.readingList).toEqual({ unavailable: 'the reading list in this evidence did not read' })
    expect(broken.floor).toBeUndefined()
    expect(broken.head).toBeUndefined()
    expect(viewOfEvidence('local', 'local', { schemaVersion: 2 })).toBeUndefined()
  })

  test('should read a record alone as codes and lanes, with no reading list, and say why', () => {
    const view = viewOfRecord('12', record)!

    expect(view).toMatchObject({ source: 'record', floor: 'medium', holds: [{ code: 'browser-uncovered', lane: 'medium' }] })
    expect(view.readingList).toBeUndefined()
    expect(view.notes[0]).toContain('guren add review --force')
  })

  test('should read this checkout\'s evidence as local, and say how to write it when there is none', async () => {
    const written = await checkout({ '.guren/evidence/evidence.json': JSON.stringify(evidence()) })
    expect(await readChange(written, 'local')).toMatchObject({ id: 'local', source: 'local', floor: 'medium' })

    const missing = await readChange(await checkout(), 'local')
    expect(missing).toMatchObject({ status: 'unavailable' })
    expect((missing as { reason: string }).reason).toContain('guren change:evidence')
  })

  test('should read a pull request from the evidence its run uploaded, else its record, with links built from the repository', async () => {
    const fromEvidence = await readChange('/repo', '12', fakeGh({ runs: [{ databaseId: 7, status: 'completed', conclusion: 'success' }], artifacts: { [`7:guren-evidence-${HEAD}`]: evidence() } })) as ChangeView
    expect(fromEvidence).toMatchObject({ id: '12', source: 'evidence', title: 'Add notes' })
    expect(fromEvidence.links).toEqual({ pull: 'https://github.com/acme/shop/pull/12', files: 'https://github.com/acme/shop/pull/12/files', blob: `https://github.com/acme/shop/blob/${HEAD}/`, baseBlob: `https://github.com/acme/shop/blob/${BASE}/` })

    const fromRecord = await readChange('/repo', '12', fakeGh({ runs: [{ databaseId: 7, status: 'completed', conclusion: 'failure' }], artifacts: { [`7:guren-record-${HEAD}`]: record } }))
    expect(fromRecord).toMatchObject({ source: 'record' })
  })

  test('should pass over a skipped run and evidence made against another base, and say why when nothing fits', async () => {
    const view = await readChange('/repo', '12', fakeGh({
      onBranch: [MAIN],
      runs: [{ databaseId: 9, status: 'completed', conclusion: 'skipped' }, { databaseId: 8, status: 'completed', conclusion: 'success' }, { databaseId: 7, status: 'completed', conclusion: 'success' }],
      artifacts: { [`8:guren-evidence-${HEAD}`]: evidence({ lane: { ...evidence().lane, base: 'd'.repeat(40) } }), [`7:guren-evidence-${HEAD}`]: evidence() },
    }))
    expect(view).toMatchObject({ source: 'evidence', floor: 'medium' })

    expect(await readChange('/repo', '12', fakeGh({ runs: [{ databaseId: 7, status: 'in_progress', conclusion: '' }] }))).toEqual({ schemaVersion: 1, status: 'unavailable', reason: 'The change.yml run on the head of #12 is in_progress.' })
    expect(await readChange('/repo', '12', fakeGh({ runs: [] }))).toMatchObject({ status: 'unavailable', reason: 'No change.yml run on the head of #12 yet.' })
  })

  test('should answer reading while a pull request read outlasts a request, then the change', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((done) => { release = done })
    const fake = fakeGh({ runs: [{ databaseId: 7, status: 'completed', conclusion: 'success' }], artifacts: { [`7:guren-evidence-${HEAD}`]: evidence() } })
    const handler = createChangeHandler('/repo', { ...fake, gh: async (args, cwd) => { await gate; return fake.gh!(args, cwd) } }, Date.now, 20)
    const read = async () => (await handler('12', new Request('http://127.0.0.1/_guren/changes/12/change.json'))).json()

    expect(await read()).toEqual({ schemaVersion: 1, status: 'reading' })
    release()
    await Bun.sleep(100)
    expect(await read()).toMatchObject({ source: 'evidence' })
  })

  test('should list this checkout\'s change in the inbox only when it is not eligible for low', () => {
    const held = viewOfEvidence('local', 'local', evidence())!
    expect(inboxFromLocalChange(held)).toEqual([{ kind: 'held-change', title: 'This checkout\'s last change:evidence', detail: 'Read it before it goes out: floor medium, held by browser-uncovered.', link: '/_guren/changes/local' }])
    expect(inboxFromLocalChange({ ...held, eligible: true })).toEqual([])
    expect(inboxFromLocalChange({ schemaVersion: 1, status: 'unavailable', reason: 'none' })).toEqual([])
  })

  test('should serve the page and its JSON through the Dev Center, and no other id', async () => {
    const dir = await checkout({ '.guren/evidence/evidence.json': JSON.stringify(evidence()) })
    const handler = createDevCenterHandler({ cwd: dir })

    expect((await handler.fetch(new Request('http://127.0.0.1/_guren/changes/local'))).headers.get('content-type')).toContain('text/html')
    expect(await (await handler.fetch(new Request('http://127.0.0.1/_guren/changes/local/change.json'))).json()).toMatchObject({ source: 'local' })
    expect((await handler.fetch(new Request('http://127.0.0.1/_guren/changes/..%2Fsecret'))).status).toBe(404)
    expect((await handler.fetch(new Request('http://127.0.0.1/_guren/changes/0'))).status).toBe(404)
  })
})
