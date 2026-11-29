import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { installAgentHarness } from '../src/agent-harness'
import { factoryStatus, formatFactoryStatus, type FactoryStageStatus, type FactoryStatusOptions } from '../src/factory-status'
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

const current: FactoryStatusOptions['reviewDoc'] = async () => ({ state: 'read', files: [{ file: 'REVIEW.md', state: 'unchanged' }], gaps: [] })
const byStage = (stages: FactoryStageStatus[]) => Object.fromEntries(stages.map((stage) => [stage.stage, stage.status]))

describe('factoryStatus (RFC 0040 §12)', () => {
  test('should report every stage missing or unknown for a bare application, with the command that moves each on', async () => {
    const report = await factoryStatus(await app(), { reviewDoc: current })
    expect(byStage(report.stages)).toEqual({ intake: 'missing', plan: 'missing', implement: 'missing', verify: 'missing', review: 'missing', merge: 'unknown', release: 'unknown', learn: 'missing' })
    expect(report.stages.find((stage) => stage.stage === 'verify')?.fix).toBe('bunx guren add review')
    expect(formatFactoryStatus(report).split('\n')).toHaveLength(8)
  })

  test('should read each stage ready where the application has what the line needs', async () => {
    const dir = await app({
      '.github/ISSUE_TEMPLATE/feature.md': '---\n---\n',
      '.github/ISSUE_TEMPLATE/defect.md': '---\n---\n',
      'docs/plans/.keep': '',
      'docs/lessons/.keep': '',
      '.github/workflows/change.yml': 'jobs:\n  change:\n    steps:\n      - run: bunx guren change:evidence --base "$BASE" --head "$HEAD"\n',
      'REVIEW.md': '# Review\n',
      'guren.review.ts': 'export default {}\n',
    })
    await installAgentHarness({ cwd: dir, mode: 'init' })
    const gh: FactoryStatusOptions['gh'] = async (args) => (args[0] === 'repo' ? 'acme/shop main\n' : args[1] === 'repos/acme/shop/rules/branches/main' ? 'pull_request required_status_checks\n' : undefined)

    expect(byStage((await factoryStatus(dir, { reviewDoc: current, remote: true, gh })).stages)).toEqual({ intake: 'ready', plan: 'ready', implement: 'ready', verify: 'ready', review: 'ready', merge: 'ready', release: 'unknown', learn: 'ready' })
  })

  test('should read a stage partial where it is half there', async () => {
    const dir = await app({
      '.github/ISSUE_TEMPLATE/defect.md': '---\n---\n',
      '.github/workflows/ci.yml': 'jobs:\n  ci:\n    steps:\n      - run: bunx guren gate\n',
      'REVIEW.md': '# Review\n',
    })
    const stale: FactoryStatusOptions['reviewDoc'] = async () => ({ state: 'read', files: [{ file: 'REVIEW.md', state: 'stale' }], gaps: [] })
    const gh: FactoryStatusOptions['gh'] = async (args) => (args[0] === 'repo' ? 'acme/shop main\n' : args[1] === 'repos/acme/shop/rules/branches/main' ? 'required_linear_history\n' : undefined)
    const stages = byStage((await factoryStatus(dir, { reviewDoc: stale, remote: true, gh })).stages)

    expect(stages).toMatchObject({ intake: 'partial', verify: 'partial', review: 'partial', merge: 'partial' })
  })

  test('should read a stage it cannot judge as unknown, never ready', async () => {
    const dir = await app({ 'REVIEW.md': '# Review\n' })
    const unreadable: FactoryStatusOptions['reviewDoc'] = async () => ({ state: 'unreadable', reasons: ['no routes'] })
    const stages = byStage((await factoryStatus(dir, { reviewDoc: unreadable, remote: true, gh: async () => undefined })).stages)

    expect(stages).toMatchObject({ review: 'unknown', merge: 'unknown' })
  })
})
