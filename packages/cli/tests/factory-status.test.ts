import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { reviewFileEntries } from '../src/add-review'
import { installAgentHarness } from '../src/agent-harness'
import { factoryStatus, formatFactoryStatus, type FactoryStage, type FactoryStageStatus, type FactoryStatusOptions, type GhResult } from '../src/factory-status'
import { createTempRoot } from './helpers'

let root: string
let apps = 0

beforeAll(async () => {
  root = await createTempRoot('guren-factory-status-')
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

async function app(files: Record<string, string> = {}): Promise<string> {
  const dir = join(root, `app-${apps++}`)
  await mkdir(dir, { recursive: true })
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true })
    await writeFile(join(dir, path), content, 'utf8')
  }
  return dir
}

const LINE: FactoryStage[] = ['intake', 'plan', 'implement', 'verify', 'review', 'merge', 'release', 'operate', 'maintain', 'learn']
const POLICY = "import { defineReviewPolicy } from '@guren/cli/review'\n\nexport default defineReviewPolicy({ approvals: { low: 0, medium: 1, high: 2 } })\n"
const workflow = (steps: string, job = '') => `name: Change\non:\n  pull_request:\njobs:\n  change:\n    runs-on: ubuntu-latest\n${job}    steps:\n      - uses: actions/checkout@v7\n${steps}`

const current: FactoryStatusOptions['reviewDoc'] = async () => ({ state: 'read', files: [{ file: 'REVIEW.md', state: 'unchanged' }], gaps: [] })
const stageOf = (stages: FactoryStageStatus[], name: string) => stages.find((stage) => stage.stage === name)
const byStage = (stages: FactoryStageStatus[]) => Object.fromEntries(stages.map((stage) => [stage.stage, stage.status]))

function fakeGh(answers: { rules?: GhResult; protection?: GhResult }): NonNullable<FactoryStatusOptions['gh']> {
  return async (args) => {
    if (args[0] === 'repo') return { ok: true, stdout: 'https://github.com/acme/shop acme/shop main\n' }
    const path = args.find((arg) => arg.startsWith('repos/'))
    if (path === 'repos/acme/shop/rules/branches/main') return answers.rules ?? { ok: true, stdout: '' }
    if (path === 'repos/acme/shop/branches/main/protection') return answers.protection ?? { ok: false, stderr: 'gh: Branch not protected (HTTP 404)' }
    return { ok: false, stderr: `unexpected ${args.join(' ')}` }
  }
}

describe('factoryStatus (RFC 0040 §12)', () => {
  test('should report every stage of the line in order, missing or unknown for a bare application, with the command that moves each on', async () => {
    const dir = await app()
    const report = await factoryStatus(dir, { reviewDoc: current, repositoryRoot: dir })

    expect(report.stages.map((stage) => stage.stage)).toEqual(LINE)
    expect(byStage(report.stages)).toEqual({ intake: 'missing', plan: 'missing', implement: 'missing', verify: 'missing', review: 'missing', merge: 'unknown', release: 'missing', operate: 'unknown', maintain: 'missing', learn: 'missing' })
    expect(stageOf(report.stages, 'verify')?.fix).toBe('bunx guren add review')
    expect(stageOf(report.stages, 'release')?.fix).toBe('bunx guren add review')
    expect(stageOf(report.stages, 'maintain')?.fix).toBe('bunx guren add review')
    expect(formatFactoryStatus(report)).toContain('read: docs/lessons/')
  })

  test('should read each stage ready where the application has what the line needs', async () => {
    const dir = await app({
      '.github/ISSUE_TEMPLATE/feature.md': '---\nname: Feature\nabout: A change to make\n---\n\n## Request\n',
      '.github/ISSUE_TEMPLATE/defect.yml': 'name: Defect\ndescription: Something broke\nbody:\n  - type: textarea\n    attributes:\n      label: What happened\n',
      'docs/plans/checkout/plan.json': '{}\n',
      'docs/lessons/0001-load-a-comment-through-its-post.md': '---\nrule: Load a comment through its post\n---\n',
      '.github/workflows/change.yml': workflow('      - run: |\n          bunx guren change:evidence --base "$BASE" --head "$HEAD"\n'),
      '.github/workflows/sweep.yml': workflow('      - name: Sweep\n        run: bunx guren sweep --file --numbers\n'),
      '.github/workflows/deploy.yml': workflow('      - run: fly deploy\n      - run: bunx guren release:record --environment production --since "$SINCE"\n'),
      'REVIEW.md': '# Review\n',
      'guren.review.ts': POLICY,
    })
    await installAgentHarness({ cwd: dir, mode: 'init' })
    const gh = fakeGh({ rules: { ok: true, stdout: 'pull_request\nrequired_status_checks\n' } })
    const stages = (await factoryStatus(dir, { reviewDoc: current, remote: true, gh, repositoryRoot: dir })).stages

    expect(byStage(stages)).toEqual({ intake: 'ready', plan: 'ready', implement: 'ready', verify: 'ready', review: 'ready', merge: 'ready', release: 'ready', operate: 'unknown', maintain: 'ready', learn: 'ready' })
  })

  test('should read the Sweep workflow guren add review ships as the maintain stage ready', async () => {
    const shipped = reviewFileEntries().find((entry) => entry.path === '.github/workflows/sweep.yml')!.contents
    const dir = await app({ '.github/workflows/sweep.yml': shipped })

    expect(stageOf((await factoryStatus(dir, { reviewDoc: current, repositoryRoot: dir })).stages, 'maintain')).toMatchObject({ status: 'ready', detail: '.github/workflows/sweep.yml files the sweep\'s issues and the monthly numbers' })
  })

  test('should read the Deploy workflow guren add review ships as the release stage partial until its Deploy step is replaced', async () => {
    const shipped = reviewFileEntries().find((entry) => entry.path === '.github/workflows/deploy.yml')!.contents
    const dir = await app({ '.github/workflows/deploy.yml': shipped })
    expect(stageOf((await factoryStatus(dir, { reviewDoc: current, repositoryRoot: dir })).stages, 'release')).toMatchObject({ status: 'partial', fix: "replace the Deploy step of .github/workflows/deploy.yml with the application's deploy command" })

    const replaced = await app({ '.github/workflows/deploy.yml': shipped.replace(/echo "guren: replace this step[^\n]*\n\s*exit 1/u, 'fly deploy') })
    expect(stageOf((await factoryStatus(replaced, { reviewDoc: current, repositoryRoot: replaced })).stages, 'release')).toMatchObject({ status: 'ready', detail: '.github/workflows/deploy.yml records each release' })
  })

  test('should not read a commented, named or disabled change:evidence as a step that runs it', async () => {
    for (const steps of [
      '      - run: echo skip # bunx guren change:evidence\n',
      '      - name: bunx guren change:evidence\n        run: echo nothing\n',
      '      - if: ${{ false }}\n        run: bunx guren change:evidence\n',
    ]) {
      const dir = await app({ '.github/workflows/change.yml': workflow(steps) })
      expect(stageOf((await factoryStatus(dir, { reviewDoc: current, repositoryRoot: dir })).stages, 'verify')?.status).toBe('missing')
    }
    const off = await app({ '.github/workflows/ci.yaml': workflow('      - run: bunx guren change:evidence\n', '    if: false\n') })
    expect(stageOf((await factoryStatus(off, { reviewDoc: current, repositoryRoot: off })).stages, 'verify')?.status).toBe('missing')
  })

  test('should read an empty template or a helper skill of another agent as not there', async () => {
    const dir = await app({ '.github/ISSUE_TEMPLATE/feature.md': '', '.github/ISSUE_TEMPLATE/defect.md': '---\n---\n' })
    await installAgentHarness({ cwd: dir, mode: 'init' })
    await rm(join(dir, '.claude/skills/fix/SKILL.md'))
    await mkdir(join(dir, '.agents/skills/fix'), { recursive: true })
    await writeFile(join(dir, '.agents/skills/fix/SKILL.md'), '# fix\n', 'utf8')
    const stages = (await factoryStatus(dir, { reviewDoc: current, repositoryRoot: dir })).stages

    expect(stageOf(stages, 'intake')?.status).toBe('partial')
    expect(stageOf(stages, 'implement')).toMatchObject({ status: 'partial', fix: 'bunx guren agent:sync' })
  })

  test('should read a stage partial where it is half there', async () => {
    const dir = await app({
      '.github/workflows/ci.yml': workflow('      - run: bunx guren gate\n'),
      '.github/workflows/sweep.yml': workflow('      - run: bunx guren sweep --json\n'),
      'REVIEW.md': '# Review\n',
    })
    const stale: FactoryStatusOptions['reviewDoc'] = async () => ({ state: 'read', files: [{ file: 'REVIEW.md', state: 'stale' }], gaps: [] })
    const stages = (await factoryStatus(dir, { reviewDoc: stale, remote: true, gh: fakeGh({ rules: { ok: true, stdout: 'required_linear_history\n' } }), repositoryRoot: dir })).stages

    expect(byStage(stages)).toMatchObject({ verify: 'partial', review: 'partial', merge: 'partial', maintain: 'partial' })
  })

  test('should read branch protection that only blocks force pushes, or a review policy that does not read, as partial at merge', async () => {
    const forcePushOnly = await app({ 'guren.review.ts': POLICY })
    const protectedOnly = await factoryStatus(forcePushOnly, { reviewDoc: current, remote: true, gh: fakeGh({ protection: { ok: true, stdout: 'false\n' } }), repositoryRoot: forcePushOnly })
    expect(stageOf(protectedOnly.stages, 'merge')?.status).toBe('partial')

    const broken = await app({ 'guren.review.ts': 'export default 3\n' })
    const policy = await factoryStatus(broken, { reviewDoc: current, remote: true, gh: fakeGh({ rules: { ok: true, stdout: 'pull_request\n' } }), repositoryRoot: broken })
    expect(stageOf(policy.stages, 'merge')).toMatchObject({ status: 'partial', fix: 'fix guren.review.ts' })

    const legacy = await factoryStatus(forcePushOnly, { reviewDoc: current, remote: true, gh: fakeGh({ rules: { ok: true, stdout: 'required_linear_history\n' }, protection: { ok: true, stdout: 'true\n' } }), repositoryRoot: forcePushOnly })
    expect(stageOf(legacy.stages, 'merge')?.status).toBe('ready')
  })

  test('should read a stage it cannot judge as unknown, never ready or missing', async () => {
    const dir = await app({ 'REVIEW.md': '# Review\n' })
    const unreadable: FactoryStatusOptions['reviewDoc'] = async () => ({ state: 'unreadable', reasons: ['no routes'] })
    const forbidden = fakeGh({ protection: { ok: false, stderr: 'gh: Resource not accessible by integration (HTTP 403)' } })
    const stages = (await factoryStatus(dir, { reviewDoc: unreadable, remote: true, gh: forbidden, repositoryRoot: dir })).stages

    expect(stageOf(stages, 'review')).toMatchObject({ status: 'unknown' })
    expect(stageOf(stages, 'review')?.detail).toContain('no routes')
    expect(stageOf(stages, 'merge')?.status).toBe('unknown')

    const noRepository = await factoryStatus(dir, { reviewDoc: current, remote: true, gh: async () => ({ ok: false, stderr: 'no remote' }), repositoryRoot: dir })
    expect(stageOf(noRepository.stages, 'merge')?.status).toBe('unknown')
  })

  test('should name the refusal when change:policy would refuse a file it keeps', async () => {
    const dir = await app({ 'REVIEW.md': '# Review\n' })
    const refused: FactoryStatusOptions['reviewDoc'] = async () => ({ state: 'read', files: [{ file: 'REVIEW.md', state: 'unchanged' }, { file: '.cursor/BUGBOT.md', state: 'refused', problems: ['an unclosed marker'] }], gaps: [] })
    const stage = stageOf((await factoryStatus(dir, { reviewDoc: refused, repositoryRoot: dir })).stages, 'review')

    expect(stage).toMatchObject({ status: 'partial', read: ['REVIEW.md', '.cursor/BUGBOT.md'] })
    expect(stage?.detail).toContain('an unclosed marker')
  })

  test('should read the issue templates and workflows of an application below the repository root from the root', async () => {
    const repository = await app({
      '.github/ISSUE_TEMPLATE/feature.md': '---\nname: Feature\n---\n',
      '.github/ISSUE_TEMPLATE/defect.md': '---\nname: Defect\n---\n',
      '.github/workflows/change.yml': workflow('      - run: bunx guren change:evidence --app apps/shop\n'),
    })
    const nested = join(repository, 'apps/shop')
    await mkdir(nested, { recursive: true })
    const stages = (await factoryStatus(nested, { reviewDoc: current, repositoryRoot: repository })).stages

    expect(byStage(stages)).toMatchObject({ intake: 'ready', verify: 'ready' })
    expect(stageOf(stages, 'verify')?.detail).toContain('../../.github/workflows/change.yml')
  })

  test('should read the maintain stage ready for the application a sweep line names, never for another or for one it only prints', async () => {
    const maintainOf = async (run: string) => {
      const repository = await app({ '.github/workflows/sweep.yml': workflow(run) })
      const nested = join(repository, 'apps/shop')
      await mkdir(nested, { recursive: true })
      return stageOf((await factoryStatus(nested, { reviewDoc: current, repositoryRoot: repository })).stages, 'maintain')?.status
    }

    expect(await maintainOf('      - run: bunx guren sweep --file --numbers\n')).toBe('missing')
    expect(await maintainOf('      - run: echo bunx guren sweep --file --app apps/shop\n')).toBe('missing')
    expect(await maintainOf('      - run: bunx guren sweep --app apps/shop # --file\n')).toBe('partial')
    expect(await maintainOf('      - run: bunx guren sweep --file --app apps/shop\n')).toBe('partial')
    expect(await maintainOf('      - run: bunx guren sweep --file --app apps/shop && echo --numbers\n')).toBe('partial')
    expect(await maintainOf('      - run: bunx guren sweep --file --numbers --app ./apps/shop/\n')).toBe('ready')
    expect(await maintainOf('      - run: cd apps/shop && bunx guren sweep --numbers --file\n')).toBe('ready')
  })

  test('should read the release stage ready for the application a release:record line names, never for another or for one it only prints', async () => {
    const releaseOf = async (run: string) => {
      const repository = await app({ '.github/workflows/deploy.yml': workflow(run) })
      const nested = join(repository, 'apps/shop')
      await mkdir(nested, { recursive: true })
      return stageOf((await factoryStatus(nested, { reviewDoc: current, repositoryRoot: repository })).stages, 'release')?.status
    }

    expect(await releaseOf('      - run: bunx guren release:record --environment production\n')).toBe('missing')
    expect(await releaseOf('      - run: echo bunx guren release:record --app apps/shop\n')).toBe('missing')
    expect(await releaseOf('      - run: bunx guren release:record --environment production --app apps/shop\n')).toBe('ready')
    expect(await releaseOf('      - run: cd apps/shop && bunx guren release:record --environment production\n')).toBe('ready')
    expect(await releaseOf('      - run: bunx guren release:record --app apps/shop && echo --environment\n')).toBe('missing')
    expect(await releaseOf('      - working-directory: apps/shop\n        run: bunx guren release:record --environment production\n')).toBe('ready')
    expect(await releaseOf('      - working-directory: ${{ inputs.app }}\n        run: bunx guren release:record --environment production\n')).toBe('missing')
  })

  test('should read a job\'s and a workflow\'s default working directory as where a command runs', async () => {
    const repository = await app({ '.github/workflows/deploy.yml': `name: Deploy\non:\n  workflow_dispatch:\ndefaults:\n  run:\n    working-directory: apps\njobs:\n  deploy:\n    runs-on: ubuntu-latest\n    defaults:\n      run:\n        working-directory: apps/shop\n    steps:\n      - run: bunx guren release:record --environment production\n` })
    const nested = join(repository, 'apps/shop')
    await mkdir(nested, { recursive: true })

    expect(stageOf((await factoryStatus(nested, { reviewDoc: current, repositoryRoot: repository })).stages, 'release')?.status).toBe('ready')
    expect(stageOf((await factoryStatus(repository, { reviewDoc: current, repositoryRoot: repository })).stages, 'release')?.status).toBe('missing')
  })
})
