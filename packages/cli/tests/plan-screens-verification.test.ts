import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { PROTOTYPE_FIXTURE_FILE } from '../src/prototype-check'
import { emitPlanTests } from '../src/plan/scaffold-tests'
import { PlanDraftSchema, type PlanDraft } from '../src/plan/schema'
import { summarize, type PlanElementStatus, type PlanStatus } from '../src/plan/status'
import { derivePlanTasks, SCREENS_TASK_ID, type PlanDerivedStep, type PlanTaskDerivation } from '../src/plan/tasks'
import { hashFiles, recordDrift } from '../src/plan/verification'
import { PlanVerifier } from '../src/plan/verify'
import type { CapturedExec } from '../src/subprocess'
import { loadCommentsPlan } from './plan-fixture'

function commentsPlan(screens: boolean): PlanDraft {
  const document = loadCommentsPlan() as Record<string, unknown>
  document.planVersion = 5
  if (screens) document.screens = 'first'
  return PlanDraftSchema.parse(document)
}

const APP = { entry: 'src/app.ts', modelFiles: { Comment: 'app/Models/Comment.ts', Post: 'app/Models/Post.ts' } }

describe('the verify commands of screens first (RFC 0040 §5)', () => {
  test('should build the prototype in the screens pages step, after the check and ahead of the tests', () => {
    const screens = derivePlanTasks(commentsPlan(true)).tasks.find((task) => task.id === SCREENS_TASK_ID)!
    const pages = screens.steps.find((step) => step.kind === 'pages')!

    expect(pages.verify.slice(0, 4)).toEqual(['codegen', 'typecheck', 'check', 'build:prototype'])
  })

  test('should build the prototype in no step of a plan without screens first', () => {
    const steps = derivePlanTasks(commentsPlan(false)).tasks.flatMap((task) => task.steps)

    expect(steps.length).toBeGreaterThan(0)
    expect(steps.filter((step) => step.verify.includes('build:prototype'))).toEqual([])
  })
})

describe('the test skeleton of screens first', () => {
  function skeleton(screens: boolean): string {
    const plan = commentsPlan(screens)
    const derivation = derivePlanTasks(plan)
    const found = derivation.tasks.flatMap((task) => task.steps.filter((step) => step.kind === 'tests').map((step) => ({ task, step })))[0]!
    return emitPlanTests(plan, derivation, found.task, found.step, { slug: 'comments', planFile: 'comments.plan.json' }, APP).file.contents
  }

  test('should take its TestApp with the prototype fixtures off, so a fixture answers no behaviour', () => {
    const contents = skeleton(true)

    expect(contents).toContain('TestApp.fromApp(app, { prototypeFixtures: false })')
    expect(contents).toContain('// Prototype fixtures are off')
  })

  test('should take its TestApp as before in a plan without screens first', () => {
    const contents = skeleton(false)

    expect(contents).toContain('TestApp.fromApp(app))')
    expect(contents).not.toContain('prototypeFixtures')
  })
})

describe('plan:verify on the screens pages step', () => {
  let root: string
  const FILES: Record<string, string> = {
    'routes/comments.ts': 'export function registerCommentRoutes() {}\n',
    'resources/js/pages/comments/Index.tsx': 'export default function Index() { return null }\n',
    [PROTOTYPE_FIXTURE_FILE]: 'export default {}\n',
  }

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'guren-plan-screens-verify-'))
    for (const [file, text] of Object.entries(FILES)) {
      await mkdir(dirname(join(root, file)), { recursive: true })
      await writeFile(join(root, file), text, 'utf8')
    }
  })

  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  const STEP: PlanDerivedStep = {
    id: `${SCREENS_TASK_ID}/pages`,
    kind: 'pages',
    elementIds: [],
    generates: [],
    acceptanceIds: [],
    verify: ['codegen', 'typecheck', 'check', 'build:prototype'],
    creates: ['route.comments.index', 'view.comments.index'],
  }
  const DERIVATION: PlanTaskDerivation = { tasks: [{ id: SCREENS_TASK_ID, title: { kind: 'screens' }, intentIds: [], dependsOn: [], steps: [STEP] }], notes: [] }

  function element(id: string, section: PlanElementStatus['section'], file: string): PlanElementStatus {
    return { id, section, change: 'add', label: id, state: 'present', properties: [{ property: 'method', verdict: 'match', planned: 'GET', actual: 'GET' }], notes: [], completesAt: 'present', files: [file] }
  }

  const JUDGED: PlanStatus = (() => {
    const elements = [element('route.comments.index', 'routes', 'routes/comments.ts'), element('view.comments.index', 'views', 'resources/js/pages/comments/Index.tsx')]
    return { elements, summary: summarize(elements) }
  })()

  function verifier(scripts: Record<string, string>, ran: string[][] = [], at = root): PlanVerifier {
    const exec: CapturedExec = async (command) => {
      ran.push(command)
      return { exitCode: 0, stdout: '', stderr: '' }
    }
    return new PlanVerifier(commentsPlan(true), DERIVATION, {
      root: at,
      planDigest: 'digest',
      status: async () => JUDGED,
      exec,
      timeoutMs: 1000,
      scripts,
      check: async () => ({ cwd: at, checks: [], passCount: 0, warnCount: 0, failCount: 0 }),
      drizzleKit: async () => ({ bin: 'drizzle-kit', config: 'drizzle.config.ts' }),
      now: () => new Date('2026-12-05T00:00:00Z'),
    })
  }

  const SCRIPTS = { codegen: 'guren codegen', typecheck: 'tsc --noEmit', 'build:prototype': 'vite build --mode prototype' }

  test("should run the application's build:prototype script and verify once it passes", async () => {
    const ran: string[][] = []
    const { record } = await verifier(SCRIPTS, ran).verify(STEP.id)

    expect(record.outcome).toBe('verified')
    expect(record.commands.map((command) => [command.command, command.status])).toContainEqual(['build:prototype', 'pass'])
    expect(ran.some((command) => command.includes('build:prototype'))).toBe(true)
  })

  test('should block the step in an application with no build:prototype script, which guren add prototype writes', async () => {
    const { 'build:prototype': _prototype, ...scripts } = SCRIPTS
    const { record } = await verifier(scripts).verify(STEP.id)

    expect(record.outcome).toBe('blocked')
    expect(record.commands.find((command) => command.command === 'build:prototype')).toMatchObject({ status: 'blocked', reason: 'no "build:prototype" script in package.json' })
  })

  test('should leave out a fixture that is not there, which would keep the record from ever standing', async () => {
    const bare = await mkdtemp(join(tmpdir(), 'guren-plan-screens-bare-'))
    try {
      for (const [file, text] of Object.entries(FILES)) {
        if (file === PROTOTYPE_FIXTURE_FILE) continue
        await mkdir(dirname(join(bare, file)), { recursive: true })
        await writeFile(join(bare, file), text, 'utf8')
      }
      const { record } = await verifier(SCRIPTS, [], bare).verify(STEP.id)

      expect(record.outcome).toBe('verified')
      expect(Object.keys(record.fingerprint.files)).not.toContain(PROTOTYPE_FIXTURE_FILE)
      expect(recordDrift(record, 'digest', await hashFiles(bare, Object.keys(record.fingerprint.files)))).toEqual([])
    } finally {
      await rm(bare, { recursive: true, force: true })
    }
  })

  test('should fingerprint the fixture, so editing it expires the record', async () => {
    const { record } = await verifier(SCRIPTS).verify(STEP.id)
    expect(Object.keys(record.fingerprint.files)).toContain(PROTOTYPE_FIXTURE_FILE)

    expect(recordDrift(record, 'digest', await hashFiles(root, Object.keys(record.fingerprint.files)))).toEqual([])
    await writeFile(join(root, PROTOTYPE_FIXTURE_FILE), 'export default { routes: {} }\n', 'utf8')
    expect(recordDrift(record, 'digest', await hashFiles(root, Object.keys(record.fingerprint.files)))).toEqual([PROTOTYPE_FIXTURE_FILE])
  })
})
