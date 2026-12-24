import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import type { CheckResult } from '../src/check-result'
import { runDocsCheck } from '../src/docs-check'
import { createTempWorkspace, type TempWorkspace } from './helpers'

const workspaces: TempWorkspace[] = []

async function check(files: Record<string, string>, changedFiles?: Set<string>): Promise<CheckResult[]> {
  const workspace = await createTempWorkspace('guren-cli-docs-config-')
  workspaces.push(workspace)
  for (const [path, content] of Object.entries({ 'package.json': '{}', ...files })) {
    const target = join(workspace.dir, path)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, content, 'utf8')
  }
  return runDocsCheck({ cwd: workspace.dir, changedFiles })
}

const doc = (status: string, type = 'adr'): string => `---\ntype: ${type}\nstatus: ${status}\n---\n# A document\n`
const statuses = (...values: string[]): string => `export default { statuses: ${JSON.stringify(values)} }\n`
const statusWarnings = (results: CheckResult[]): string[] =>
  results.filter((result) => result.key.startsWith('docs-status:') && result.status === 'warn').map((result) => result.filePath!)

afterEach(async () => {
  await Promise.all(workspaces.splice(0).map((workspace) => workspace.cleanup()))
})

describe('config/docs.ts', () => {
  test('should accept the statuses it lists and warn on any other', async () => {
    const results = await check({
      'config/docs.ts': statuses('accepted', 'in-progress'),
      'docs/a.md': doc('accepted'),
      'docs/b.md': doc('in-progress'),
      'docs/c.md': doc('acepted'),
      'docs/d.md': doc('draft'),
      'modules/billing/docs/e.md': doc('accepted'),
    })

    expect(statusWarnings(results)).toEqual(['docs/c.md'])
    expect(results.some((result) => result.key === 'docs-config')).toBe(false)
  })

  test('should name the file in the suggestion when a status is not listed', async () => {
    const results = await check({ 'docs/a.md': doc('accepted') })

    expect(results.find((result) => result.key === 'docs-status:docs/a.md')?.suggestion).toContain('config/docs.ts')
  })

  test('should keep a lesson to the OKF statuses, without pointing it at the file', async () => {
    const results = await check({ 'config/docs.ts': statuses('accepted'), 'docs/lessons/0001-a.md': doc('accepted', 'lesson') })
    const warning = results.find((result) => result.key === 'docs-status:docs/lessons/0001-a.md')

    expect(warning?.status).toBe('warn')
    expect(warning?.message).toContain('the only ones a lesson takes')
    expect(warning?.suggestion).not.toContain('config/docs.ts')
  })

  test.each([
    ['no default export', 'export const statuses = []\n', 'must export a default object'],
    ['a misspelt key', "export default { status: ['accepted'] }\n", 'has no option `status`'],
    ['a status that is no string', "export default { statuses: ['accepted', 1] }\n", 'non-empty strings'],
    ['an empty status', "export default { statuses: ['accepted', ' '] }\n", 'non-empty strings'],
    ['a file that throws', "throw new Error('boom')\n", 'boom'],
  ])('should warn and accept nothing extra on %s', async (_case, config, message) => {
    const results = await check({ 'config/docs.ts': config, 'docs/a.md': doc('accepted') })

    const warning = results.find((result) => result.key === 'docs-config')
    expect(warning?.status).toBe('warn')
    expect(warning?.message).toContain(message)
    expect(statusWarnings(results)).toEqual(['docs/a.md'])
  })

  test('should judge unchanged documents again when the file changed', async () => {
    const files = { 'config/docs.ts': statuses('approved'), 'docs/a.md': doc('accepted'), 'docs/b.md': doc('approved') }

    expect(statusWarnings(await check(files, new Set(['config/docs.ts'])))).toEqual(['docs/a.md'])
    expect(statusWarnings(await check(files, new Set(['docs/b.md'])))).toEqual([])
  })
})
