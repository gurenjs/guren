import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { navigationEntryChanges } from '../src/change/app-navigation'
import { applyPlanDeclarations, type DeclarationSubject, type OpenPlan } from '../src/change/declarations'
import { judgeChangeLane, type ChangeFact, type ChangeLaneReport } from '../src/change/lane'
import { openChange, resolveChange } from '../src/change/resolve'
import { PlanSchema, type PlanDraft } from '../src/plan/schema'
import { createTempRoot } from './helpers'
import { approvePlanFile, loadApprovedCommentsPlan } from './plan-fixture'

const PATH = 'config/navigation.ts'
const PLAN_FILE = 'docs/plans/comments/plan.json'

const nav = (entries: string[], imports = ''): string => `import { defineNavigation } from '@guren/core'
${imports}
export default defineNavigation([
${entries.map((entry) => `  ${entry},\n`).join('')}])
`
const HOME = "{ label: 'Home', route: 'home' }"
const DASHBOARD = "{ label: 'Dashboard', route: 'dashboard', show: { auth: 'required' } }"
const BASE = nav([HOME, DASHBOARD])
const COMMENT_IMPORT = "import { Comment } from '@/app/Models/Comment'\n"
const COMMENTS = "{ label: 'Comments', route: 'comments.index', show: { can: ['delete', Comment] } }"

describe('navigationEntryChanges (RFC 0040 §5)', () => {
  test('should read entries added, changed and removed by route, with the can import an added entry needs', () => {
    const head = nav(["{ label: 'Dashboard', route: 'dashboard', show: { auth: 'guest' } }", COMMENTS], COMMENT_IMPORT)
    expect(navigationEntryChanges(BASE, head, PATH)).toEqual({
      added: [{ route: 'comments.index', label: 'Comments', can: { ability: 'delete', className: 'Comment', module: 'app/Models/Comment', binding: 'named:@/app/Models/Comment:Comment' } }],
      changed: [{ base: { route: 'dashboard', label: 'Dashboard', auth: 'required' }, head: { route: 'dashboard', label: 'Dashboard', auth: 'guest' } }],
      removed: [{ route: 'home', label: 'Home' }],
    })
    // Removing the entry takes its import with it.
    expect(navigationEntryChanges(nav([HOME, COMMENTS], COMMENT_IMPORT), nav([HOME]), PATH)).toMatchObject({ added: [], changed: [], removed: [{ route: 'comments.index' }] })
    // nav:add reuses an import the file already has, and nav:remove keeps one something else uses.
    const used = `${COMMENT_IMPORT}export const models = [Comment]\n`
    expect(navigationEntryChanges(nav([HOME], used), nav([HOME, COMMENTS], used), PATH)).toMatchObject({ added: [{ route: 'comments.index' }], changed: [], removed: [] })
    expect(navigationEntryChanges(nav([HOME, COMMENTS], used), nav([HOME], used), PATH)).toMatchObject({ added: [], changed: [], removed: [{ route: 'comments.index' }] })
  })

  test('should read a kept entry whose model is bound otherwise as changed', () => {
    const base = nav([HOME, COMMENTS], COMMENT_IMPORT)
    const head = nav([HOME, COMMENTS], "import Comment from '@/app/Models/Comment'\n")
    expect(navigationEntryChanges(base, head, PATH)?.changed.map(({ base: from, head: to }) => [from.can?.binding, to.can?.binding])).toEqual([['named:@/app/Models/Comment:Comment', 'default:@/app/Models/Comment:']])
  })

  test('should give nothing when the file differs by anything but entries', () => {
    const cases: Array<[string, string]> = [
      ['kept entries moved', nav([DASHBOARD, HOME])],
      ['a kept entry written otherwise', nav(['{ label: "Home", route: `home` }', DASHBOARD])],
      ['an added entry with a key the reading passes over', nav([HOME, DASHBOARD, "{ label: 'Jobs', route: 'jobs.index', icon: 'briefcase' }"])],
      ['an added entry naming a key twice', nav([HOME, DASHBOARD, "{ label: track(), label: 'Jobs', route: 'jobs.index' }"])],
      ['an added entry whose show is empty', nav([HOME, DASHBOARD, "{ label: 'Jobs', route: 'jobs.index', show: {} }"])],
      ['an entry removed with a key the reading passes over', nav([HOME])],
      ['a kept route named with a NUL moved', nav(["{ label: 'B', route: 'a\\u0000a' }", "{ label: 'A', route: 'a' }", HOME, DASHBOARD])],
      ['an import no entry uses', nav([HOME, DASHBOARD], "import './boot'\n")],
      ['another statement', `${BASE}\nconsole.log('loaded')\n`],
      ['a comment', `// links\n${BASE}`],
      ['a file that is no definition', 'export default []\n'],
    ]
    const bases: Record<string, string> = {
      'an entry removed with a key the reading passes over': nav([HOME, "{ label: 'Dashboard', route: 'dashboard', icon: track() }"]),
      'a kept route named with a NUL moved': nav(["{ label: 'A', route: 'a' }", "{ label: 'B', route: 'a\\u0000a' }", HOME, DASHBOARD]),
    }
    for (const [what, head] of cases) expect([what, navigationEntryChanges(bases[what] ?? BASE, head, PATH)]).toEqual([what, undefined])
  })
})

const plan = (navigation: unknown[]): PlanDraft => PlanSchema.parse({ ...loadApprovedCommentsPlan(), planVersion: 2, navigation })

const ADD = { id: 'nav.comments', change: { kind: 'add' }, route: 'comments.index', label: 'Comments', can: { ability: 'delete', policy: 'policy.comment' } }
const ALTER = { id: 'nav.dashboard', change: { kind: 'alter' }, route: 'dashboard', label: 'Overview' }
const DROP = { id: 'nav.home', change: { kind: 'drop', reason: 'The brand links home.' }, route: 'home' }

describe('applyPlanDeclarations on navigation entries', () => {
  const MODEL = "import { defineModel } from '@guren/core'\n\nexport class Comment extends defineModel(comments) {}\n"
  let models: Record<string, string> = { 'app/Models/Comment.ts': MODEL }
  const judge = async (plans: OpenPlan[], head: string, base = BASE) => {
    const changes = navigationEntryChanges(base, head, PATH)!
    const subjects = new Map<ChangeFact, DeclarationSubject>()
    const fact = (code: ChangeFact['code'], route: string, subject: DeclarationSubject): ChangeFact => {
      const value: ChangeFact = { code, lane: 'medium', target: route, files: [PATH], evidence: 'static', message: route }
      subjects.set(value, subject)
      return value
    }
    const facts = [
      ...changes.added.map((entry) => fact('nav-added', entry.route, { kind: 'navigation', change: 'add', path: PATH, route: entry.route, head: entry })),
      ...changes.changed.map(({ base: from, head: to }) => fact('nav-changed', to.route, { kind: 'navigation', change: 'alter', path: PATH, route: to.route, base: from, head: to })),
      ...changes.removed.map((entry) => fact('nav-removed', entry.route, { kind: 'navigation', change: 'drop', path: PATH, route: entry.route, base: entry })),
    ]
    const result = await applyPlanDeclarations(facts, subjects, plans, async (path) => models[path] ?? null)
    return result.map((entry) => [entry.code, entry.target, entry.lane, entry.declaredBy])
  }
  const declared = (navigation: unknown[]): OpenPlan[] => [{ file: PLAN_FILE, plan: plan(navigation) }]

  test('should declare each entry as its element states it', async () => {
    const head = nav(["{ label: 'Overview', route: 'dashboard', show: { auth: 'required' } }", COMMENTS], COMMENT_IMPORT)
    expect(await judge(declared([ADD, ALTER, DROP]), head)).toEqual([
      ['nav-added', 'comments.index', 'low', `${PLAN_FILE}#nav.comments`],
      ['nav-changed', 'dashboard', 'low', `${PLAN_FILE}#nav.dashboard`],
      ['nav-removed', 'home', 'low', `${PLAN_FILE}#nav.home`],
    ])
  })

  test('should not declare an addition that shows more or less than its element, or a model imported from elsewhere', async () => {
    const heads = [
      nav([HOME, DASHBOARD, "{ label: 'Comments', route: 'comments.index', show: { auth: 'required', can: ['delete', Comment] } }"], COMMENT_IMPORT),
      nav([HOME, DASHBOARD, "{ label: 'Comments', route: 'comments.index' }"]),
      nav([HOME, DASHBOARD, "{ label: 'Remarks', route: 'comments.index', show: { can: ['delete', Comment] } }"], COMMENT_IMPORT),
      nav([HOME, DASHBOARD, COMMENTS], "import { Comment } from '@/app/Domain/Comment'\n"),
    ]
    for (const head of heads) expect(await judge(declared([ADD]), head)).toEqual([['nav-added', 'comments.index', 'medium', undefined]])
  })

  test('should not declare a can model the head does not hold as a value class', async () => {
    const head = nav([HOME, DASHBOARD, COMMENTS], COMMENT_IMPORT)
    expect(await judge(declared([ADD]), nav([HOME, DASHBOARD, COMMENTS], "import type { Comment } from '@/app/Models/Comment'\n"))).toEqual([['nav-added', 'comments.index', 'medium', undefined]])
    try {
      models = {}
      expect(await judge(declared([ADD]), head)).toEqual([['nav-added', 'comments.index', 'medium', undefined]])
      models = { 'app/Models/Comment.ts': MODEL, 'app/Models/Comment.js': 'export class Comment {}\n' }
      expect(await judge(declared([ADD]), head)).toEqual([['nav-added', 'comments.index', 'medium', undefined]])
    } finally {
      models = { 'app/Models/Comment.ts': MODEL }
    }
  })

  test('should tell a number JSON cannot write from null', async () => {
    const element = { id: 'nav.team', change: { kind: 'add' }, route: 'team.index', label: 'Team', where: [{ field: 'teamId', value: null }] }
    expect(await judge(declared([element]), nav([HOME, DASHBOARD, "{ label: 'Team', route: 'team.index', show: { where: { teamId: null } } }"]))).toEqual([['nav-added', 'team.index', 'low', `${PLAN_FILE}#nav.team`]])
    expect(await judge(declared([element]), nav([HOME, DASHBOARD, "{ label: 'Team', route: 'team.index', show: { where: { teamId: 1e309 } } }"]))).toEqual([['nav-added', 'team.index', 'medium', undefined]])
  })

  test('should not declare a change to what its element leaves unstated', async () => {
    const head = nav([HOME, "{ label: 'Overview', route: 'dashboard' }"])
    expect(await judge(declared([ALTER]), head)).toEqual([['nav-changed', 'dashboard', 'medium', undefined]])
  })

  test('should not declare an entry no element of that change names, or two open plans name', async () => {
    const head = nav([DASHBOARD])
    expect(await judge(declared([{ ...DROP, change: { kind: 'alter' } }]), head)).toEqual([['nav-removed', 'home', 'medium', undefined]])
    expect(await judge([...declared([DROP]), { file: 'docs/plans/other/plan.json', plan: plan([DROP]) }], head)).toEqual([['nav-removed', 'home', 'medium', undefined]])
  })
})

describe('change:lane on config/navigation.ts', () => {
  let root: string

  beforeAll(async () => {
    root = await createTempRoot('guren-change-navigation-')
  })

  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  async function git(args: string[]): Promise<string> {
    const proc = Bun.spawn(['git', ...args], { cwd: root, stdout: 'pipe', stderr: 'pipe' })
    const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    if (code !== 0) throw new Error(`git ${args.join(' ')} failed with code ${code}: ${stderr}`)
    return stdout.trim()
  }

  async function commit(files: Record<string, string>): Promise<string> {
    for (const [path, content] of Object.entries(files)) {
      await mkdir(dirname(join(root, path)), { recursive: true })
      await writeFile(join(root, path), content, 'utf8')
    }
    await git(['add', '-A'])
    await git(['commit', '--allow-empty', '-m', 'change'])
    return git(['rev-parse', 'HEAD'])
  }

  async function laneOf(base: string, head: string): Promise<ChangeLaneReport> {
    const change = await resolveChange(root, base, head)
    const { reader, dispose } = openChange(root, change)
    try {
      return await judgeChangeLane(change, reader)
    } finally {
      await dispose()
    }
  }

  test('should read the entries as nav-* facts, lowered where an open plan states them, and anything else as source-edited', async () => {
    await git(['init', '--initial-branch=main'])
    await git(['config', 'user.email', 'test@example.com'])
    await git(['config', 'user.name', 'Test'])
    const planPath = join(root, PLAN_FILE)
    await mkdir(dirname(planPath), { recursive: true })
    await writeFile(planPath, JSON.stringify({ ...loadApprovedCommentsPlan(), planVersion: 2, navigation: [DROP] }), 'utf8')
    await approvePlanFile(planPath)
    const base = await commit({ [PATH]: BASE })
    const navFacts = (report: ChangeLaneReport) => report.facts.filter((fact) => fact.files.includes(PATH)).map((fact) => [fact.code, fact.lane, fact.target, fact.declaredBy])

    expect(navFacts(await laneOf(base, await commit({ [PATH]: nav([DASHBOARD, "{ label: 'Jobs', route: 'jobs.index' }"]) }))))
      .toEqual([['nav-added', 'medium', 'jobs.index', undefined], ['nav-removed', 'low', 'home', `${PLAN_FILE}#nav.home`]])
    // Kept entries moved beside the declared removal: the move is no entry's, so nothing is lowered.
    const base2 = await commit({ [PATH]: nav([HOME, DASHBOARD, "{ label: 'Jobs', route: 'jobs.index' }"]) })
    expect(navFacts(await laneOf(base2, await commit({ [PATH]: nav(["{ label: 'Jobs', route: 'jobs.index' }", DASHBOARD]) }))))
      .toEqual([['source-edited', 'medium', undefined, undefined]])
  })
})
