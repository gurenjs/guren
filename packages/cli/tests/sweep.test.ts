import { afterAll, describe, expect, test } from 'bun:test'
import { appendFile, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

import { installAgentHarness } from '../src/agent-harness'
import type { GhRunner } from '../src/github-cli'
import { formatSweep, runSweep, SWEEP_CLASSES, type SweepClass, type SweepReader, type SweepReport } from '../src/sweep'
import { fileSweepIssues, readSweepMarker, renderSweepIssueBody, sweepKeyId } from '../src/sweep-issues'
import { createTempRoot } from './helpers'

const roots: string[] = []
afterAll(async () => {
  await Promise.all(roots.map((dir) => rm(dir, { recursive: true, force: true })))
})

const NOW = new Date('2026-12-07T04:23:00Z')
const clean: SweepReader = async () => ({ items: [] })

function readers(overrides: Partial<Record<SweepClass, SweepReader>> = {}): Record<SweepClass, SweepReader> {
  return Object.fromEntries(SWEEP_CLASSES.map((name) => [name, overrides[name] ?? clean])) as Record<SweepClass, SweepReader>
}

interface Issue {
  number: number
  body: string
}

/** `gh` over an in-memory repository: the calls made, and the open sweep issues they leave. */
function fakeGh(open: Issue[] = [], options: { listFails?: boolean; createFails?: boolean; commentFails?: boolean } = {}): { gh: GhRunner; calls: string[][]; open: Issue[] } {
  const calls: string[][] = []
  let next = 100
  const gh: GhRunner = async (args) => {
    calls.push([...args])
    const flag = (name: string) => args[args.indexOf(name) + 1]!
    if (args[0] === 'repo') return { ok: true, stdout: 'https://github.com/acme/shop acme/shop main\n' }
    if (args[0] === 'issue' && args[1] === 'list') return options.listFails ? { ok: false, stderr: 'HTTP 502\nmore' } : { ok: true, stdout: JSON.stringify(open) }
    if (args[0] === 'label') return { ok: false, stderr: 'label "guren:sweep" already exists' }
    if (args[0] === 'issue' && args[1] === 'create') {
      if (options.createFails) return { ok: false, stderr: 'could not add label: guren:sweep not found' }
      open.push({ number: ++next, body: flag('--body') })
      return { ok: true, stdout: `https://github.com/acme/shop/issues/${next}\n` }
    }
    const issue = open.find((entry) => entry.number === Number(args[2]))
    if (args[0] === 'issue' && args[1] === 'edit' && issue) {
      issue.body = flag('--body')
      return { ok: true, stdout: '' }
    }
    if (args[0] === 'issue' && args[1] === 'close' && issue) {
      open.splice(open.indexOf(issue), 1)
      return { ok: true, stdout: '' }
    }
    if (args[0] === 'issue' && args[1] === 'comment') return options.commentFails ? { ok: false, stderr: 'HTTP 403: Resource not accessible' } : { ok: true, stdout: '' }
    return { ok: false, stderr: `unexpected ${args.join(' ')}` }
  }
  return { gh, calls, open }
}

const report = (classes: Partial<Record<SweepClass, Omit<SweepReport['classes'][number], 'class'>>>): SweepReport => ({
  reportVersion: 1,
  classes: SWEEP_CLASSES.map((name) => ({ class: name, items: [], ...classes[name] })),
})

describe('runSweep (RFC 0040 §10)', () => {
  test('should read every class in order and turn a reader that throws into a class it could not read', async () => {
    const result = await runSweep('/app', {
      readers: readers({
        docs: async () => ({ items: [{ key: 'docs:link:a.md', text: 'docs/a.md links to a missing page' }] }),
        spec: async () => {
          throw new Error('schema did not import\nstack')
        },
      }),
    })

    expect(result.classes.map((reading) => reading.class)).toEqual([...SWEEP_CLASSES])
    expect(result.classes.find((reading) => reading.class === 'spec')).toEqual({ class: 'spec', items: [], unread: 'bunx guren check --spec failed: schema did not import' })
    const text = formatSweep(result)
    expect(text).toContain('docs          1 finding  (bunx guren check --docs)')
    expect(text).toContain('not read: bunx guren check --spec failed')
    expect(text).toContain('harness       clean')
  })

  test('should read harness drift only where a harness is installed, and tell an edited file from a missing one', async () => {
    const root = await createTempRoot('guren-sweep-')
    roots.push(root)
    const bare = join(root, 'bare')
    const app = join(root, 'app')
    await mkdir(bare, { recursive: true })
    await mkdir(app, { recursive: true })
    const { harness: _default, ...others } = readers()
    const onlyHarness = { readers: others }
    const harnessOf = async (dir: string) => (await runSweep(dir, onlyHarness)).classes.find((reading) => reading.class === 'harness')!

    expect((await harnessOf(bare)).items).toEqual([])
    const installed = await installAgentHarness({ cwd: app, mode: 'init' })
    expect((await harnessOf(app)).items.filter((item) => item.key.startsWith('harness:.claude'))).toEqual([])
    const [edited, removed] = installed.writtenManaged.filter((file) => file.startsWith('.claude/rules/'))
    await appendFile(join(app, edited!), '\nlocal edit\n', 'utf8')
    await rm(join(app, removed!))

    const items = (await harnessOf(app)).items
    expect(items).toContainEqual({ key: `harness:${edited}`, text: `${edited} differs from the template of the installed @guren/cli` })
    expect(items).toContainEqual({ key: `harness:${removed}`, text: `${removed} is missing; the installed @guren/cli ships it` })
  })
})

describe('fileSweepIssues (RFC 0040 §10)', () => {
  test('should open one labelled issue per class with findings or a short read, and leave a clean class alone', async () => {
    const fake = fakeGh()
    const results = await fileSweepIssues('/app', report({
      docs: { items: [{ key: 'k1', text: 'docs/a.md: a <b>broken</b> link' }] },
      dependencies: { items: [], unread: 'the dependency scan is unavailable' },
    }), { gh: fake.gh, now: NOW, env: {} })

    expect(results.map((result) => [result.class, result.action, result.issue])).toEqual([
      ['dependencies', 'opened', 101], ['harness', 'clean', undefined], ['docs', 'opened', 102], ['spec', 'clean', undefined], ['review', 'clean', undefined], ['line', 'clean', undefined],
    ])
    const create = fake.calls.find((call) => call[1] === 'create' && call.includes('Sweep: documentation checks'))!
    expect(create).toEqual(expect.arrayContaining(['--repo', 'github.com/acme/shop', '--label', 'guren:sweep']))
    const body = fake.open[1]!.body
    expect(readSweepMarker(body)).toEqual({ class: 'docs', app: '', ids: [sweepKeyId('k1')] })
    expect(body).toContain('- **new** docs/a.md: a &lt;b>broken&lt;/b> link')
    expect(body).toContain('`bunx guren check --docs` reported 1 finding on the sweep of 2026-12-07.')
    expect(fake.open[0]!.body).toContain('this list may be short: the dependency scan is unavailable')
    expect(fake.calls.filter((call) => call[0] === 'label')).toHaveLength(1)
  })

  test('should rewrite an open issue, comment on what is new, leave an unchanged one alone and close a class that came back clean', async () => {
    const previous = renderSweepIssueBody({ class: 'docs', items: [{ key: 'k1', text: 'one' }] }, { app: '', previous: new Set([sweepKeyId('k1')]), now: new Date('2026-11-30T00:00:00Z'), env: {} })
    const spec = renderSweepIssueBody({ class: 'spec', items: [{ key: 's1', text: 'drift' }] }, { app: '', previous: new Set([sweepKeyId('s1')]), now: new Date('2026-11-30T00:00:00Z'), env: {} })
    const line = renderSweepIssueBody({ class: 'line', items: [{ key: 'line:verify', text: 'verify is missing' }] }, { app: '', previous: new Set(), now: NOW, env: {} })
    const fake = fakeGh([{ number: 7, body: previous }, { number: 8, body: spec }, { number: 9, body: line }])

    const results = await fileSweepIssues('/app', report({
      docs: { items: [{ key: 'k1', text: 'one' }, { key: 'k2', text: 'two' }] },
      spec: { items: [{ key: 's1', text: 'drift' }] },
    }), { gh: fake.gh, now: NOW, env: { GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'acme/shop', GITHUB_RUN_ID: '42' } })

    expect(results.filter((result) => result.action !== 'clean').map((result) => [result.class, result.action, result.issue, result.newKeys])).toEqual([
      ['docs', 'updated', 7, ['k2']], ['spec', 'unchanged', 8, undefined], ['line', 'closed', 9, undefined],
    ])
    expect(fake.open.find((issue) => issue.number === 7)!.body).toContain('- **new** two\n')
    expect(fake.open.find((issue) => issue.number === 7)!.body).toContain('([run](https://github.com/acme/shop/actions/runs/42))')
    expect(fake.calls.find((call) => call[1] === 'comment')).toEqual(expect.arrayContaining(['7', '--body', '1 new finding since the last sweep; the body lists them as **new**.']))
    expect(fake.calls.find((call) => call[1] === 'close')).toEqual(expect.arrayContaining(['9', '--reason', 'completed']))
    expect(fake.calls.some((call) => call[1] === 'create')).toBe(false)
  })

  test('should keep each application of a repository apart and ignore an issue the sweep did not write', async () => {
    const other = renderSweepIssueBody({ class: 'docs', items: [{ key: 'k1', text: 'one' }] }, { app: 'apps/admin', previous: new Set(), now: NOW, env: {} })
    const fake = fakeGh([{ number: 3, body: other }, { number: 4, body: 'Sweep: documentation checks, written by hand' }])

    const results = await fileSweepIssues('/repo/apps/shop', report({ docs: { items: [{ key: 'k1', text: 'one' }] } }), { gh: fake.gh, app: 'apps/shop', now: NOW, env: {} })

    expect(results.find((result) => result.class === 'docs')).toMatchObject({ action: 'opened', issue: 101 })
    expect(fake.calls.find((call) => call[0] === 'issue' && call[1] === 'create')).toContain('Sweep: documentation checks (apps/shop)')
    expect(readSweepMarker(fake.open.at(-1)!.body)).toEqual({ class: 'docs', app: 'apps/shop', ids: [sweepKeyId('k1')] })
    expect(fake.open.at(-1)!.body).toContain('`bunx guren check --docs --app apps/shop`')
  })

  test('should refuse to file when the issues cannot be listed, and report a create that fails without stopping the rest', async () => {
    await expect(fileSweepIssues('/app', report({}), { gh: fakeGh([], { listFails: true }).gh, now: NOW, env: {} })).rejects.toThrow('could not be listed, so none was filed: HTTP 502')

    const results = await fileSweepIssues('/app', report({ docs: { items: [{ key: 'k1', text: 'one' }] }, spec: { items: [{ key: 's1', text: 'two' }] } }), { gh: fakeGh([], { createFails: true }).gh, now: NOW, env: {} })
    expect(results.filter((result) => result.action === 'failed').map((result) => [result.class, result.reason])).toEqual([
      ['docs', 'could not add label: guren:sweep not found'], ['spec', 'could not add label: guren:sweep not found'],
    ])
  })

  test('should keep a finding that spells the marker, a link or a mention from rewriting the issue or notifying anyone', () => {
    const body = renderSweepIssueBody({ class: 'docs', items: [{ key: 'k-->x', text: '<!-- guren:sweep spec --> see [x](https://evil.test) @someone' }] }, { app: '', previous: new Set(), now: NOW, env: { GITHUB_SERVER_URL: 'http://github.com', GITHUB_REPOSITORY: 'acme/shop', GITHUB_RUN_ID: '1' } })

    expect(readSweepMarker(body)).toEqual({ class: 'docs', app: '', ids: [sweepKeyId('k-->x')] })
    expect(body).toContain('&lt;!-- guren:sweep spec --> see \\[x\\](https://evil.test) @\u2060someone')
    expect(body).not.toContain('[run]')
  })

  test('should keep the marker whole however many findings there are, and quote an application path a shell would split', () => {
    const items = Array.from({ length: 3000 }, (_, index) => ({ key: `docs:link:${'x'.repeat(200)}${index}`, text: `finding ${index} ${'y'.repeat(800)}` }))
    const body = renderSweepIssueBody({ class: 'docs', items }, { app: 'apps/my shop', previous: new Set(), now: NOW, env: {} })

    expect(body.length).toBeLessThanOrEqual(60_000)
    expect(readSweepMarker(body)).toMatchObject({ class: 'docs', app: 'apps/my shop' })
    expect(readSweepMarker(body)!.ids).toHaveLength(2000)
    expect(body).toContain("`bunx guren check --docs --app 'apps/my shop'`")
    expect(body).toMatch(/- and \d+ more; run the command to see them all\./u)
  })

  test('should keep the ids of findings a short read missed, so they are not announced as new once it reads whole', () => {
    const body = renderSweepIssueBody({ class: 'spec', items: [{ key: 's2', text: 'two' }], unread: 'docs/spec/er.md: skipped' }, { app: '', previous: new Set([sweepKeyId('s1')]), now: NOW, env: {} })

    expect(readSweepMarker(body)!.ids).toEqual([sweepKeyId('s2'), sweepKeyId('s1')])
  })

  test('should close the newer duplicates of a class, and leave the body alone when the comment on new findings fails', async () => {
    const old = renderSweepIssueBody({ class: 'docs', items: [{ key: 'k1', text: 'one' }] }, { app: '', previous: new Set(), now: NOW, env: {} })
    const fake = fakeGh([{ number: 12, body: old }, { number: 5, body: old }], { commentFails: true })

    const results = await fileSweepIssues('/app', report({ docs: { items: [{ key: 'k1', text: 'one' }, { key: 'k2', text: 'two' }] } }), { gh: fake.gh, now: NOW, env: {} })

    expect(results.find((result) => result.class === 'docs')).toEqual({ class: 'docs', action: 'failed', issue: 5, reason: 'HTTP 403: Resource not accessible', duplicates: [12] })
    expect(fake.calls.find((call) => call[1] === 'close')).toEqual(expect.arrayContaining(['12', '--reason', 'not planned']))
    expect(fake.open.map((issue) => [issue.number, issue.body])).toEqual([[5, old]])
  })
})
