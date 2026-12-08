import { afterAll, describe, expect, it } from 'bun:test'

import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  judgeSelection,
  loadSetupOptions,
} from '../packages/cli/templates/agent-catalog/skills/guren-new-app/scripts/setup.ts'

/**
 * `command` is run by an agent in a shell, so the rule under test is that no
 * word of it comes from the request: each is the name pattern or a listed value.
 */

const options = loadSetupOptions()
const dirs: string[] = []
async function emptyDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'guren-setup-'))
  dirs.push(dir)
  return dir
}
afterAll(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

const base = { name: 'shop', blueprint: 'default', db: 'sqlite', mode: 'ssr', auth: false, agents: ['claude'], git: false }

describe('judgeSelection', () => {
  it('builds the command from a full selection', async () => {
    const judged = judgeSelection({ ...base, auth: true, agents: ['codex', 'claude'], git: true }, options, await emptyDir())
    expect(judged).toEqual({
      ok: true,
      selection: { name: 'shop', blueprint: 'default', db: 'sqlite', mode: 'ssr', auth: true, agents: ['claude', 'codex'], git: true },
      command: ['bunx', 'create-guren-app', 'shop', '--blueprint', 'default', '--db', 'sqlite', '--mode', 'ssr', '--auth', '--agents', 'claude,codex', '--git'],
    })
  })

  it('leaves --mode and --auth out for a starter with no pages', async () => {
    const judged = judgeSelection({ ...base, blueprint: 'api', mode: 'spa', auth: true }, options, await emptyDir())
    expect(judged.ok && judged.command).toEqual(['bunx', 'create-guren-app', 'shop', '--blueprint', 'api', '--db', 'sqlite', '--agents', 'claude', '--no-git'])
  })

  it('leaves --auth out for a starter that ships authentication', async () => {
    const judged = judgeSelection({ ...base, blueprint: 'blog', auth: true }, options, await emptyDir())
    expect(judged.ok && judged.command).not.toContain('--auth')
  })

  it('passes `none` when no agent is picked', async () => {
    const judged = judgeSelection({ ...base, agents: [] }, options, await emptyDir())
    expect(judged.ok && judged.command.slice(-3, -1)).toEqual(['--agents', 'none'])
  })

  it('says --no-git rather than leaving the flag out, which a terminal run would ask about', async () => {
    const off = judgeSelection({ ...base, git: false }, options, await emptyDir())
    const on = judgeSelection({ ...base, git: true }, options, await emptyDir())
    expect(off.ok && off.command.at(-1)).toBe('--no-git')
    expect(on.ok && on.command.at(-1)).toBe('--git')
  })

  it.each([
    'a; rm -rf ~',
    'a b',
    '$(id)',
    '`id`',
    '../up',
    '-rf',
    '.hidden',
    'Shop',
    'a/b',
    '',
    'a'.repeat(65),
  ])('refuses the name %p', async (name) => {
    expect(judgeSelection({ ...base, name }, options, await emptyDir()).ok).toBe(false)
  })

  it('refuses a name that is not a string', async () => {
    expect(judgeSelection({ ...base, name: ['shop'] }, options, await emptyDir()).ok).toBe(false)
  })

  it.each([
    ['blueprint', 'default --force'],
    ['db', 'sqlite; id'],
    ['mode', 'ssr && id'],
  ])('refuses a %s outside its list', async (key, value) => {
    expect(judgeSelection({ ...base, [key]: value }, options, await emptyDir()).ok).toBe(false)
  })

  it('refuses an agent outside the list rather than dropping it', async () => {
    const judged = judgeSelection({ ...base, agents: ['claude', 'x --force'] }, options, await emptyDir())
    expect(judged).toEqual({ ok: false, error: 'The agent list names an agent this page does not offer.' })
  })

  it('refuses an agent list that is not a list', async () => {
    expect(judgeSelection({ ...base, agents: 'claude' }, options, await emptyDir()).ok).toBe(false)
  })

  it('refuses a directory that exists and is not empty, and takes an empty one', async () => {
    const cwd = await emptyDir()
    await mkdir(join(cwd, 'shop'))
    expect(judgeSelection(base, options, cwd).ok).toBe(true)
    await writeFile(join(cwd, 'shop', 'README.md'), '')
    expect(judgeSelection(base, options, cwd)).toEqual({ ok: false, error: 'shop already exists here and is not an empty directory.' })
  })

  it('refuses a name that is a file here, without throwing', async () => {
    const cwd = await emptyDir()
    await writeFile(join(cwd, 'package.json'), '{}')
    expect(judgeSelection({ ...base, name: 'package.json' }, options, cwd)).toEqual({
      ok: false,
      error: 'package.json already exists here and is not an empty directory.',
    })
  })

  it('refuses a name that is a link, even to an empty directory', async () => {
    const cwd = await emptyDir()
    await symlink(await emptyDir(), join(cwd, 'shop'))
    expect(judgeSelection(base, options, cwd).ok).toBe(false)
  })

  it('refuses a request that holds no object', async () => {
    expect(judgeSelection(null, options, await emptyDir()).ok).toBe(false)
    expect(judgeSelection('shop', options, await emptyDir()).ok).toBe(false)
  })
})
