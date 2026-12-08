import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

import { createDevCenterHandler } from '../src/dev-center'
import { inboxFromPlans } from '../src/dev-center-inbox'
import { walkBuildPath, walkJsonPath, walkPagePath, walkRoute, walkSitePath } from '../src/dev-center-links'
import type { DevCenterPlan } from '../src/dev-center-page/plans'
import { framePath } from '../src/dev-center-page/walk'
import { componentOfHistoryState, viewsForComponent, withWalkComment } from '../src/dev-center-page/walk-model'
import { walkBuildDir, type WalkReport } from '../src/dev-center-walk'
import type { PlanOverview } from '../src/docs-viewer-plans'
import type { CapturedExec } from '../src/subprocess'
import { createTempRoot } from './helpers'

const ORIGIN = 'http://127.0.0.1:4000'
let ROOT: string
let apps = 0

beforeAll(async () => {
  ROOT = await createTempRoot('guren-dev-center-walk-')
})

afterAll(async () => {
  await rm(ROOT, { recursive: true, force: true })
})

/** An app with the comments plan under screens first, a prototype fixture and an installed `vite`. */
async function createApp(edit: (plan: Record<string, unknown>) => void = () => {}): Promise<string> {
  const app = join(ROOT, `app-${apps++}`)
  const plan = JSON.parse(readFileSync(join(import.meta.dir, 'fixtures/plan/comments.plan.json'), 'utf8')) as Record<string, unknown>
  plan.planVersion = 5
  plan.screens = 'first'
  edit(plan)
  const files: Record<string, string> = {
    'docs/plans/comments/plan.json': `${JSON.stringify(plan, null, 2)}\n`,
    'resources/js/prototype/index.ts': 'export default {}\n',
    'node_modules/vite/package.json': JSON.stringify({ name: 'vite', bin: { vite: 'bin/vite.js' } }),
  }
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(app, path)), { recursive: true })
    await writeFile(join(app, path), content)
  }
  return app
}

const get = (path: string) => new Request(`${ORIGIN}${path}`)
const post = (path: string, origin = ORIGIN) => new Request(`${ORIGIN}${path}`, { method: 'POST', headers: { origin } })

/** An exec that answers codegen and writes the build `files` for `vite build`, counting each command. */
function fakeBuild(files: Record<string, string>, exitCode = 0): { exec: CapturedExec; calls: string[][] } {
  const calls: string[][] = []
  const exec: CapturedExec = async (command, cwd) => {
    calls.push(command)
    if (command.includes('build') && exitCode === 0) {
      const outDir = command[command.indexOf('--outDir') + 1]!
      for (const [path, content] of Object.entries(files)) {
        await mkdir(dirname(resolve(cwd, outDir, path)), { recursive: true })
        await writeFile(resolve(cwd, outDir, path), content)
      }
    }
    return { exitCode: command.includes('build') ? exitCode : 0, stdout: command.includes('build') && exitCode !== 0 ? 'error TS2322: broken' : '', stderr: '' }
  }
  return { exec, calls }
}

/** The walk's JSON once its build settled: the build route answers 202 and the page reads this back. */
async function settled(handler: { fetch(request: Request): Promise<Response> }): Promise<WalkReport> {
  for (let attempt = 0; attempt < 200; attempt++) {
    const report = await (await handler.fetch(get(walkJsonPath('comments')))).json() as WalkReport
    if (report.build.state !== 'building') return report
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('the build did not settle')
}

describe('walkRoute (RFC 0040 §5)', () => {
  test('should read the page, its JSON, its build and its site, and refuse a slug no walk is built for', () => {
    expect(walkRoute(walkPagePath('comments'))).toEqual({ slug: 'comments', resource: 'page' })
    expect(walkRoute(walkJsonPath('comments'))).toEqual({ slug: 'comments', resource: 'json' })
    expect(walkRoute(walkBuildPath('comments'))).toEqual({ slug: 'comments', resource: 'build' })
    expect(walkRoute(walkSitePath('comments'))).toEqual({ slug: 'comments', resource: 'site', file: '' })
    expect(walkRoute(`${walkSitePath('comments')}assets/app.js`)).toEqual({ slug: 'comments', resource: 'site', file: 'assets/app.js' })
    expect(walkRoute('/_guren/walk/..')).toBeUndefined()
    expect(walkRoute('/_guren/walk/team%20space')).toBeUndefined()
    expect(walkRoute('/_guren/walk/comments/other')).toBeUndefined()
  })
})

describe('the walk handler', () => {
  test('should list the plan views and say there is nothing built yet', async () => {
    const app = await createApp()
    const response = await createDevCenterHandler({ cwd: app }).fetch(get(walkJsonPath('comments')))
    const report = await response.json() as WalkReport

    expect(response.status).toBe(200)
    expect(report).toMatchObject({ file: 'docs/plans/comments/plan.json', build: { state: 'none' }, site: '/_guren/walk/comments/site/', feedbackFile: '.guren/plans/comments.feedback.json' })
    expect(report.refusal).toBeUndefined()
    expect(report.views).toEqual([{ id: 'view.posts.show', page: 'posts/Show', purpose: 'Show a post with its comments and a form to add one.' }])
    // The comments plan adds a POST and a DELETE route, neither a page to open.
    expect(report.starts).toEqual([])
  })

  test('should refuse a plan that does not order screens first, and an app with no prototype fixture', async () => {
    const plain = await createApp((plan) => { delete plan.screens })
    const report = await (await createDevCenterHandler({ cwd: plain }).fetch(get(walkJsonPath('comments')))).json() as WalkReport
    expect(report.refusal).toBe('This plan does not order screens first, so it has no prototype to walk.')

    const bare = await createApp()
    await rm(join(bare, 'resources/js/prototype/index.ts'))
    const build = await createDevCenterHandler({ cwd: bare }).fetch(post(walkBuildPath('comments')))
    expect(build.status).toBe(409)
    expect(await build.json()).toMatchObject({ error: { code: 'no-walk' } })
  })

  test('should build with codegen and then the app\'s own Vite under the walk\'s base, once for two clicks', async () => {
    const app = await createApp()
    const { exec: write, calls } = fakeBuild({ 'index.html': '<!doctype html><title>prototype</title>' })
    let release!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    // Held until both clicks are in, so the second finds the first still running.
    const exec: CapturedExec = async (command, cwd, options) => { await held; return write(command, cwd, options) }
    const handler = createDevCenterHandler({ cwd: app, walk: { exec } })
    const first = await handler.fetch(post(walkBuildPath('comments')))
    const second = await handler.fetch(post(walkBuildPath('comments')))

    expect(first.status).toBe(202)
    expect(((await second.json()) as WalkReport).build.state).toBe('building')
    expect(((await (await handler.fetch(get(walkJsonPath('comments')))).json()) as WalkReport).build.state).toBe('building')
    release()
    expect((await settled(handler)).build.state).toBe('built')
    expect(calls).toHaveLength(2)
    expect(calls[0]!.slice(-1)).toEqual(['codegen'])
    const outDir = calls[1]![calls[1]!.indexOf('--outDir') + 1]!
    expect(calls[1]!.slice(1)).toEqual([join(app, 'node_modules/vite/bin/vite.js'), 'build', '--mode', 'prototype', '--base', '/_guren/walk/comments/site/', '--outDir', outDir, '--no-emptyOutDir'])
    // Built beside the walk and moved over it: the staging directory is gone, the walk holds the build.
    expect(dirname(outDir)).toBe(join(app, dirname(walkBuildDir('comments'))))
    expect(outDir).not.toBe(join(app, walkBuildDir('comments')))
    expect(await readFile(join(app, walkBuildDir('comments'), 'index.html'), 'utf8')).toBe('<!doctype html><title>prototype</title>')
    expect(await readFile(join(outDir, 'index.html'), 'utf8').catch(() => 'gone')).toBe('gone')
    expect(await readFile(join(app, '.guren/dev-center/.gitignore'), 'utf8')).toBe('*\n')
  })

  test('should leave the last build in place when a rebuild fails', async () => {
    const app = await createApp()
    await mkdir(join(app, walkBuildDir('comments')), { recursive: true })
    await writeFile(join(app, walkBuildDir('comments'), 'index.html'), 'earlier')
    const handler = createDevCenterHandler({ cwd: app, walk: fakeBuild({ 'index.html': 'half' }, 1) })
    await handler.fetch(post(walkBuildPath('comments')))

    expect((await settled(handler)).build.state).toBe('failed')
    expect(await readFile(join(app, walkBuildDir('comments'), 'index.html'), 'utf8')).toBe('earlier')
  })

  test('should keep a failed build\'s output, and refuse a build another site asks for', async () => {
    const app = await createApp()
    const handler = createDevCenterHandler({ cwd: app, walk: fakeBuild({}, 1) })
    await handler.fetch(post(walkBuildPath('comments')))

    expect((await settled(handler)).build).toMatchObject({ state: 'failed', output: 'vite build exited with 1:\nerror TS2322: broken' })
    expect((await handler.fetch(post(walkBuildPath('comments'), 'https://hostile.example'))).status).toBe(403)
    expect((await handler.fetch(get(walkBuildPath('comments')))).status).toBe(405)
  })

  test('should serve the build to a frame of its own origin, the shell for a page path, and nothing outside it', async () => {
    const app = await createApp()
    const handler = createDevCenterHandler({ cwd: app, walk: fakeBuild({ 'index.html': '<!doctype html>shell', 'assets/app.js': 'console.log(1)' }) })
    await handler.fetch(post(walkBuildPath('comments')))
    await settled(handler)
    await writeFile(join(app, 'secret.txt'), 'secret')
    await symlink(join(app, 'secret.txt'), join(app, walkBuildDir('comments'), 'linked.txt'))

    const script = await handler.fetch(get(`${walkSitePath('comments')}assets/app.js`))
    expect(script.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(script.headers.get('content-security-policy')).toBe("frame-ancestors 'self'")
    expect(await script.text()).toBe('console.log(1)')
    expect(await (await handler.fetch(get(`${walkSitePath('comments')}posts/1`))).text()).toBe('<!doctype html>shell')
    expect(await (await handler.fetch(get(walkSitePath('comments')))).text()).toBe('<!doctype html>shell')
    expect((await handler.fetch(get(`${walkSitePath('comments')}assets/missing.js`))).status).toBe(404)
    // `%2F` is left alone by URL parsing, so the handler sees the encoded slashes and decodes them itself.
    expect((await handler.fetch(get(`${walkSitePath('comments')}..%2F..%2F..%2Fsecret.txt`))).status).toBe(404)
    expect((await handler.fetch(get(`${walkSitePath('comments')}assets%2Fapp.js`))).status).toBe(404)
    expect((await handler.fetch(get(`${walkSitePath('comments')}linked.txt`))).status).toBe(404)
    // A frame opening a page whose last segment has a dot still gets the shell; a script asking for it does not.
    const frameRequest = new Request(`${ORIGIN}${walkSitePath('comments')}reports/2026.12`, { headers: { 'sec-fetch-dest': 'iframe' } })
    expect(await (await handler.fetch(frameRequest)).text()).toBe('<!doctype html>shell')
    expect((await handler.fetch(get(`${walkSitePath('comments')}reports/2026.12`))).status).toBe(404)
  })

  test('should serve nothing when a link stands in for a directory above the build', async () => {
    const app = await createApp()
    const outside = join(ROOT, `outside-${apps}`)
    await mkdir(join(outside, 'walk', 'comments'), { recursive: true })
    await writeFile(join(outside, 'walk', 'comments', 'index.html'), 'outside')
    await mkdir(join(app, '.guren'), { recursive: true })
    await symlink(outside, join(app, '.guren/dev-center'))
    const handler = createDevCenterHandler({ cwd: app })

    expect((await handler.fetch(get(walkSitePath('comments')))).status).toBe(404)
    expect((await handler.fetch(get(`${walkSitePath('comments')}index.html`))).status).toBe(404)
  })

  test('should serve the walk page as the shell, framing its own origin only', async () => {
    const app = await createApp()
    const page = await createDevCenterHandler({ cwd: app }).fetch(get(walkPagePath('comments')))

    expect(page.status).toBe(200)
    expect(page.headers.get('content-security-policy')).toContain("frame-src 'self';")
    expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
  })
})

describe('the walk in the inbox', () => {
  const plan = (overrides: Partial<DevCenterPlan>): DevCenterPlan => ({
    file: 'docs/plans/comments/plan.json', slug: 'comments', title: 'Comments', standing: 'draft', entities: [], steps: [], waivers: [], next: [], status: 'bunx guren plan:status docs/plans/comments/plan.json', ...overrides,
  })
  const overview = (plans: DevCenterPlan[]): PlanOverview => ({ schemaVersion: 1, plans, unreadable: [] } as unknown as PlanOverview)

  test('should link a screens-first plan to review to its walk, and no other plan', () => {
    expect(inboxFromPlans(overview([plan({ screens: true })]), '/app').items[0]?.walk).toBe('/_guren/walk/comments')
    expect(inboxFromPlans(overview([plan({})]), '/app').items[0]?.walk).toBeUndefined()
    // The walk happens while the plan is proposed and its screens task is worked on.
    const proposed = plan({ standing: 'proposed', screens: true, steps: [{ id: 'task/screens/pages', task: 'Screens', state: 'verified' }] as DevCenterPlan['steps'] })
    expect(inboxFromPlans(overview([proposed]), '/app').items[0]?.walk).toBe('/_guren/walk/comments')
  })
})

describe('the walk panel', () => {
  const views = [{ id: 'view.posts.show', page: 'posts/Show', purpose: 'One post.' }, { id: 'view.posts.index', page: 'posts/Index', purpose: 'Every post.' }]

  test('should find the views the open page renders by its page id', () => {
    expect(viewsForComponent(views, 'posts/Show').map((view) => view.id)).toEqual(['view.posts.show'])
    expect(viewsForComponent(views, 'posts/Edit')).toEqual([])
    expect(viewsForComponent(views, undefined)).toEqual([])
  })

  test('should add a comment after the one saved for the view, keeping its verdict and every other element and answer', () => {
    const saved = {
      planHash: 'h1',
      answers: [{ questionId: 'question.order', option: 'newest' }],
      elements: [{ elementId: 'view.posts.show', verdict: 'changes' as const, comment: 'Too dense.' }, { elementId: 'model.comment', verdict: 'approve' as const, comment: '' }],
    }

    expect(withWalkComment(saved, null, 'view.posts.show', ' Show the author. ')).toEqual({
      planHash: 'h1',
      answers: saved.answers,
      elements: [{ elementId: 'view.posts.show', verdict: 'changes', comment: 'Too dense.\n\nShow the author.' }, saved.elements[1]],
    })
    expect(withWalkComment(null, 'h2', 'view.posts.index', 'Paginate.')).toEqual({ planHash: 'h2', answers: [], elements: [{ elementId: 'view.posts.index', verdict: null, comment: 'Paginate.' }] })
    expect(withWalkComment(null, null, 'view.posts.index', 'Paginate.')).toEqual({ answers: [], elements: [{ elementId: 'view.posts.index', verdict: null, comment: 'Paginate.' }] })
    // The plan as it reads now names the hash; a review saved before it had one keeps none of its own.
    expect(withWalkComment({ ...saved, planHash: 'stale' }, 'h3', 'view.posts.show', 'x').planHash).toBe('h3')
    expect(withWalkComment(saved, null, 'view.posts.show', 'x').planHash).toBe('h1')
  })

  test('should keep a typed path below the build, every segment and query value encoded again', () => {
    expect(framePath('/posts')).toBe('posts')
    expect(framePath('posts/1/edit?page=2&q=a b')).toBe('posts/1/edit?page=2&q=a%20b')
    expect(framePath('/../../_guren/inbox')).toBe('_guren/inbox')
    expect(framePath('/posts/%2E%2E/x')).toBe('x')
    expect(framePath('//evil.example/x')).toBe('evil.example/x')
    expect(framePath('javascript:alert(1)')).toBe('javascript%3Aalert(1)')
    // A value may hold `=` and a query may hold a second `?`: only the first of each splits.
    expect(framePath('/search?q=a=b&next=/x?y')).toBe('search?q=a%3Db&next=%2Fx%3Fy')
  })

  test('should read the component of the page a history entry holds, and nothing from an encrypted one', () => {
    expect(componentOfHistoryState({ page: { component: 'posts/Show', props: {} } })).toBe('posts/Show')
    expect(componentOfHistoryState({ page: new ArrayBuffer(8) })).toBeUndefined()
    expect(componentOfHistoryState(null)).toBeUndefined()
  })
})
