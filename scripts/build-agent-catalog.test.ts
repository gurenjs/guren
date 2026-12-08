import { afterAll, beforeAll, describe, expect, it } from 'bun:test'

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import {
  CATALOG_INPUTS,
  CLI_MANIFEST,
  assertChangesetGate,
  assertCommandsAndFlags,
  assertMinCli,
  assertPortableManifest,
  assertSetupOptions,
  assertTargets,
  changesetNames,
  claudePluginValidate,
  renderCatalog,
  schemaIdentityProblems,
  untrackedFiles,
  validateAgainstSchema,
  writeCatalog,
} from './build-agent-catalog.ts'
import { repoRoot } from './workspace-packages.ts'

/**
 * Every rule below is pinned in both directions: it passes on the real rendered
 * payload, and fails on a synthetic file carrying exactly the defect it claims
 * to catch. The positive half alone cannot tell a rule from a no-op.
 */

const md = (path: string, content: string) => [{ path, content }]

/** One render, shared: nothing here mutates the array. */
let rendered: Promise<Awaited<ReturnType<typeof renderCatalog>>>
const catalog = () => (rendered ??= renderCatalog())

describe('renderCatalog', () => {
  it('renders the full published tree with no token left behind', async () => {
    const files = await catalog()
    const paths = files.map((f) => f.path).sort()
    expect(paths).toEqual(
      [
        '.claude-plugin/marketplace.json',
        'CONTRIBUTING.md',
        'LICENSE',
        'README.md',
        'plugins/guren/.claude-plugin/plugin.json',
        'plugins/guren/LICENSE',
        'plugins/guren/README.md',
        'plugins/guren/plugin.json',
        'plugins/guren/skills/guren-harness/SKILL.md',
        'plugins/guren/skills/guren-new-app/SKILL.md',
        'plugins/guren/skills/guren-new-app/assets/setup-options.json',
        'plugins/guren/skills/guren-new-app/assets/setup.html',
        'plugins/guren/skills/guren-new-app/scripts/setup.ts',
      ].sort(),
    )
    for (const file of files) {
      expect(file.content).not.toMatch(/__[A-Z][A-Z_]*__/u)
    }
  })

  it('renders one manifest template into both locations, differing only by $schema', async () => {
    const files = await catalog()
    const root = JSON.parse(files.find((f) => f.path === 'plugins/guren/plugin.json')!.content)
    const claude = JSON.parse(files.find((f) => f.path === 'plugins/guren/.claude-plugin/plugin.json')!.content)
    expect(root.$schema).toBe('https://agent-plugins.org/schemas/1.0.0/plugin.schema.json')
    expect(claude.$schema).toBeUndefined()
    const { $schema: _s, ...rest } = root
    expect(claude).toEqual(rest)
  })

  it('the plugin version is the workspace @guren/cli version', async () => {
    const files = await catalog()
    const cli = (await Bun.file(new URL('../packages/cli/package.json', import.meta.url)).json()) as { version: string }
    const root = JSON.parse(files.find((f) => f.path === 'plugins/guren/plugin.json')!.content)
    const market = JSON.parse(files.find((f) => f.path === '.claude-plugin/marketplace.json')!.content)
    expect(root.version).toBe(cli.version)
    expect(market.plugins[0].version).toBe(cli.version)
  })

  it('the pre-app skill never invokes bunx guren before an app exists', async () => {
    // every `bunx guren` line must come after the scaffold + postcondition
    // section: before an app exists it runs the npm placeholder, which exits 1
    const files = await catalog()
    const skill = files.find((f) => f.path.endsWith('guren-new-app/SKILL.md'))!.content
    const handoff = skill.indexOf('## Check the postcondition')
    expect(handoff).toBeGreaterThan(0)
    const before = skill.slice(0, handoff)
    // the only allowed mention before the postcondition is the explicit "do not run" warning
    const invocations = [...before.matchAll(/bunx guren [a-z]/gu)].map((m) => m[0])
    expect(invocations).toEqual([])
  })
})

describe('untrackedFiles', () => {
  let repo: string
  beforeAll(async () => {
    repo = await mkdtemp(join(tmpdir(), 'guren-catalog-untracked-'))
    const git = (...args: string[]) => {
      const proc = Bun.spawnSync(['git', '-c', 'core.hooksPath=', ...args], { cwd: repo })
      if (!proc.success) throw new Error(`git ${args.join(' ')} failed: ${proc.stderr.toString().trim()}`)
    }
    git('init', '--quiet')
    await mkdir(join(repo, 'skills', 'one', 'assets'), { recursive: true })
    await writeFile(join(repo, 'skills', 'one', 'SKILL.md'), '')
    await writeFile(join(repo, 'skills', 'one', 'assets', 'staged.json'), '{}')
    git('add', 'skills')
    await writeFile(join(repo, 'skills', 'one', 'notes.txt'), '')
    await writeFile(join(repo, 'skills', 'one', 'assets', 'ignored.log'), '')
    await writeFile(join(repo, '.git', 'info', 'exclude'), '*.log\n')
    await writeFile(join(repo, 'outside.txt'), '')
  })
  afterAll(async () => {
    await rm(repo, { recursive: true, force: true })
  })

  it('lists what git does not track under the directory, ignored files included, and nothing outside it', () => {
    expect(untrackedFiles(join(repo, 'skills')).sort()).toEqual(['one/assets/ignored.log', 'one/notes.txt'])
  })
  it('throws where git cannot answer', async () => {
    const plain = await mkdtemp(join(tmpdir(), 'guren-catalog-untracked-'))
    try {
      expect(() => untrackedFiles(plain)).toThrow('git ls-files failed')
    } finally {
      await rm(plain, { recursive: true, force: true })
    }
  })
  it('finds none in this checkout, or the render above would have refused', () => {
    const stray = untrackedFiles(join(repoRoot, 'packages/cli/templates/agent-catalog/skills'))
    expect(stray.filter((path) => !path.split('/').some((part) => part.startsWith('.')))).toEqual([])
  })
})

describe('the command registry is importable', () => {
  it('builds on import without running the CLI or touching the filesystem', () => {
    // The audit imports `commands.ts`, which is only safe while importing it stays
    // inert: a stray console line, prompt or warning in any of the ~50 command
    // modules would run on every audit and publish. What is pinned is output, not
    // every side effect — a top-level `await` would still pass. GUREN_QUIET_DUPLICATE_ORM
    // silences the one line this workspace prints by design (`src` and `dist` @guren/orm coexist).
    const probe = Bun.spawnSync([
      process.execPath,
      '-e',
      "import('./packages/cli/src/commands.ts').then((m) => { if (Object.keys(m.builtinSubCommands).length === 0) process.exit(3) })",
    ], { cwd: repoRoot, env: { ...process.env, GUREN_QUIET_DUPLICATE_ORM: '1' } })

    expect(probe.exitCode).toBe(0)
    expect(probe.stdout.toString()).toBe('')
    expect(probe.stderr.toString()).toBe('')
  })
})

describe('audit: commands and flags', () => {
  it('passes on the real payload', async () => {
    expect(await assertCommandsAndFlags(await catalog())).toEqual([])
  })

  it('fails on a command the CLI does not register', async () => {
    const problems = await assertCommandsAndFlags(md('x.md', 'Run `bunx guren agent:frobnicate` now.'))
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('agent:frobnicate')
  })

  it('fails on a bare `guren <cmd>` too — prose names commands without bunx', async () => {
    const problems = await assertCommandsAndFlags(md('x.md', 'Then run guren fooble and see.'))
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('fooble')
  })

  it('fails on a flag the named command does not declare', async () => {
    const problems = await assertCommandsAndFlags(md('x.md', '`bunx guren agent:init --yolo`'))
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('--yolo')
  })

  it('binds a flag to its command, not to the CLI as a whole', async () => {
    // --target is real on agent:init and absent on check; a flat "exists
    // somewhere" set would accept this
    const problems = await assertCommandsAndFlags(md('x.md', '`bunx guren check --target codex`'))
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('--target')
  })

  it('accepts flags the command does declare, and the universal --help', async () => {
    expect(await assertCommandsAndFlags(md('x.md', '`bunx guren agent:init --target codex --force` and `guren check --help`'))).toEqual([])
  })

  it('does not read prose after an inline span as flags', async () => {
    expect(await assertCommandsAndFlags(md('x.md', 'Use `guren check` — the --changed flag is optional prose here.'))).toEqual([])
  })

  it('attributes flags per invocation when several share a line', async () => {
    // --target belongs to agent:init, not to check; a greedy rest-of-line
    // capture would blame check for a flag it never declared
    expect(await assertCommandsAndFlags(md('x.md', '`guren check && guren agent:init --target codex`'))).toEqual([])
    const bad = await assertCommandsAndFlags(md('x.md', '`guren check --target codex && guren agent:init`'))
    expect(bad).toHaveLength(1)
    expect(bad[0]).toContain('check')
  })

  it('accepts the root --version probe the harness skill relies on', async () => {
    expect(await assertCommandsAndFlags(md('x.md', 'Run `bunx guren --version` first.'))).toEqual([])
  })
})

describe('audit: changeset gate parser', () => {
  it('reads a quoted key', () => {
    expect(changesetNames('---\n"@guren/cli": minor\n---\n\nbody\n', '@guren/cli')).toBe(true)
  })
  it('reads an unquoted key', () => {
    expect(changesetNames('---\n@guren/cli: patch\n---\n\nbody\n', '@guren/cli')).toBe(true)
  })
  it('reads a key that is not first', () => {
    expect(changesetNames('---\n"@guren/orm": minor\n"@guren/cli": patch\n---\n', '@guren/cli')).toBe(true)
  })
  it('does not count a mention in the Markdown body', () => {
    expect(changesetNames('---\n"@guren/orm": minor\n---\n\nSee "@guren/cli": it is unaffected.\n', '@guren/cli')).toBe(false)
  })
  it('does not count a different package', () => {
    expect(changesetNames('---\n"@guren/cli-extras": minor\n---\n', '@guren/cli')).toBe(false)
  })
  it('the gate watches every file renderCatalog reads', () => {
    // LICENSE is copied into the payload and the schema drives validation, so a
    // change to either publishes
    expect(CATALOG_INPUTS).toContain('LICENSE')
    expect(CATALOG_INPUTS.some((i) => i.startsWith('packages/cli/templates/agent-catalog'))).toBe(true)
  })
})

describe('audit: targets', () => {
  it('passes on the real payload', async () => {
    expect(assertTargets(await catalog())).toEqual([])
  })
  it('fails on a target outside AGENT_TARGETS', () => {
    const problems = assertTargets(md('x.md', '`bunx guren agent:init --target codex,windsurf`'))
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('windsurf')
  })
  it('accepts `all`', () => {
    expect(assertTargets(md('x.md', '`bunx guren agent:init --target all`'))).toEqual([])
  })
})

describe('audit: setup page options', () => {
  const OPTIONS = 'plugins/guren/skills/guren-new-app/assets/setup-options.json'
  const SCRIPT = 'plugins/guren/skills/guren-new-app/scripts/setup.ts'
  const PAGE = 'plugins/guren/skills/guren-new-app/assets/setup.html'

  /** The real payload with one of the two setup files rewritten. */
  async function withEdit(path: string, edit: (content: string) => string) {
    return (await catalog()).map((f) => (f.path === path ? { path, content: edit(f.content) } : f))
  }
  const editOptions = (edit: (options: Record<string, Array<Record<string, unknown>>>) => void) =>
    withEdit(OPTIONS, (content) => {
      const options = JSON.parse(content) as Record<string, Array<Record<string, unknown>>>
      edit(options)
      return JSON.stringify(options)
    })

  it('passes on the real payload, against the flags the scaffolder declares', async () => {
    expect(assertSetupOptions(await catalog())).toEqual([])
  })
  it('fails on a starter the scaffolder lacks and on one the page lacks', async () => {
    const files = await editOptions((options) => {
      options.blueprints = options.blueprints!.filter((b) => b.value !== 'worker')
      options.blueprints.push({ value: 'shop', label: 'Shop', pages: true, auth: 'optional' })
    })
    const problems = assertSetupOptions(files)
    expect(problems).toHaveLength(2)
    expect(problems.join('\n')).toContain('lacks worker')
    expect(problems.join('\n')).toContain('offers shop')
  })
  it('fails on a starter whose auth or pages the scaffolder judges otherwise', async () => {
    const files = await editOptions((options) => {
      options.blueprints!.find((b) => b.value === 'blog')!.auth = 'optional'
      options.blueprints!.find((b) => b.value === 'api')!.pages = true
    })
    const problems = assertSetupOptions(files)
    expect(problems).toHaveLength(2)
    expect(problems.join('\n')).toContain('blueprint blog has auth: optional')
    expect(problems.join('\n')).toContain('blueprint api has pages: true')
  })
  it('fails on a database, mode or agent the scaffolder does not take', async () => {
    const files = await editOptions((options) => {
      options.databases!.push({ value: 'mssql', label: 'SQL Server', container: true })
      options.modes!.push({ value: 'ssg', label: 'SSG' })
      options.agents!.push({ value: 'windsurf', label: 'Windsurf' })
    })
    const problems = assertSetupOptions(files).join('\n')
    expect(problems).toContain('databases offers mssql')
    expect(problems).toContain('modes offers ssg')
    expect(problems).toContain('agents offers windsurf')
  })
  it('fails on a database whose container claim is wrong', async () => {
    const files = await editOptions((options) => {
      options.databases!.find((d) => d.value === 'sqlite')!.container = true
    })
    expect(assertSetupOptions(files)).toEqual([expect.stringContaining('database sqlite has container: true')])
  })
  it('fails on a flag the scaffolder does not declare', async () => {
    const files = await withEdit(SCRIPT, (content) => content.replace("'--blueprint'", "'--starter'"))
    expect(assertSetupOptions(files)).toEqual([expect.stringContaining('create-guren-app --starter')])
  })
  it('fails on such a flag in double quotes too', async () => {
    const files = await withEdit(SCRIPT, (content) => content.replace("'--blueprint'", '"--starter"'))
    expect(assertSetupOptions(files)).toEqual([expect.stringContaining('create-guren-app --starter')])
  })
  it('judges each flag against the declared set it is given', async () => {
    const declared = new Set(['blueprint', 'db', 'mode', 'auth', 'agents', 'git'])
    expect(assertSetupOptions(await catalog(), () => declared)).toEqual([expect.stringContaining('create-guren-app --no-git')])
  })
  it('fails on a value listed twice', async () => {
    const files = await editOptions((options) => {
      options.agents!.push({ ...options.agents![0]! })
    })
    expect(assertSetupOptions(files)).toEqual([expect.stringContaining('agents lists claude more than once')])
  })
  it('fails when the declared flags could not be read, or the script names no flag', async () => {
    expect(assertSetupOptions(await catalog(), () => undefined)).toEqual([expect.stringContaining('could not read')])
    const noFlags = await withEdit(SCRIPT, () => 'export {}')
    expect(assertSetupOptions(noFlags)).toEqual([expect.stringContaining('no quoted --flag')])
  })
  it.each([OPTIONS, SCRIPT, PAGE])('fails when %s is missing from the payload', async (path) => {
    const files = (await catalog()).filter((f) => f.path !== path)
    expect(assertSetupOptions(files)).toEqual([`${path} was not rendered`])
  })
})

describe('audit: minimum CLI claim', () => {
  it('is not ahead of the workspace version', async () => {
    expect(await assertMinCli()).toEqual([])
  })
})

const PORTABLE_SCHEMA_ID = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json'

describe('audit: Agent Plugins v1 manifest', () => {
  const rootManifest = (obj: Record<string, unknown>) => [
    { path: 'plugins/guren/plugin.json', content: JSON.stringify(obj) },
  ]
  const valid = {
    $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
    name: 'guren',
    version: '1.0.0',
  }

  it('passes on the real payload', async () => {
    expect(await assertPortableManifest(await catalog())).toEqual([])
  })
  it('fails when $schema is missing (required by the spec)', async () => {
    const { $schema: _s, ...noSchema } = valid
    const problems = await assertPortableManifest(rootManifest(noSchema))
    expect(problems.some((p) => p.includes('$schema'))).toBe(true)
  })
  it('fails on an unknown top-level field — the schema is closed', async () => {
    const problems = await assertPortableManifest(rootManifest({ ...valid, mcpServers: {} }))
    expect(problems).toEqual(['plugin.json: field "mcpServers" is not permitted (closed schema)'])
  })
  it("fails on a name that violates the schema's own pattern", async () => {
    for (const bad of ['Guren', 'guren--skills', 'guren..skills', '-guren', 'guren.', 'a'.repeat(65), '']) {
      const problems = await assertPortableManifest(rootManifest({ ...valid, name: bad }))
      expect(problems.some((p) => p.includes('plugin.json.name'))).toBe(true)
    }
  })
  it("accepts every valid name shape, including mixed separators the spec's pattern admits", async () => {
    // a-.b is valid per the schema (only -- and .. are forbidden); a stricter
    // hand-written regex rejects it
    for (const ok of ['my-plugin', 'acme.tools', 'lint3r', 'a', 'a-.b', 'a.-b']) {
      expect(await assertPortableManifest(rootManifest({ ...valid, name: ok }))).toEqual([])
    }
  })
  it('enforces field types the schema declares, not just top-level keys', async () => {
    const problems = await assertPortableManifest(rootManifest({ ...valid, keywords: ['ok', 42] }))
    expect(problems.some((p) => p.includes('keywords[1]'))).toBe(true)
    const author = await assertPortableManifest(rootManifest({ ...valid, author: { name: 'x', twitter: '@x' } }))
    expect(author.some((p) => p.includes('author') && p.includes('twitter'))).toBe(true)
    const version = await assertPortableManifest(rootManifest({ ...valid, version: 1 }))
    expect(version.some((p) => p.includes('plugin.json.version'))).toBe(true)
  })
  it('fails on an extensions namespace that is not an object — a schema-valued additionalProperties', async () => {
    // the vendored schema constrains each namespace with `{"type":"object"}`
    // rather than with `false`, so a validator that only understands the
    // boolean form waves this through
    const problems = await assertPortableManifest(rootManifest({ ...valid, extensions: { 'com.example': 42 } }))
    expect(problems.some((p) => p.includes('extensions') && p.includes('com.example'))).toBe(true)
    expect(await assertPortableManifest(rootManifest({ ...valid, extensions: { 'com.example': {} } }))).toEqual([])
  })
  it('refuses to validate against a vendored schema that is no longer the spec schema', () => {
    // `{}` is itself a valid JSON Schema that accepts every document, so a
    // gutted or truncated vendored copy would turn this rule green, not red
    expect(schemaIdentityProblems({})).not.toEqual([])
    expect(schemaIdentityProblems({ $id: PORTABLE_SCHEMA_ID, required: ['$schema', 'name'], additionalProperties: true })).toEqual([
      'plugin.schema.json: the root is no longer a closed schema',
    ])
    expect(
      schemaIdentityProblems({ $id: PORTABLE_SCHEMA_ID, required: ['$schema', 'name'], additionalProperties: false }),
    ).toEqual([])
  })
  it('validateAgainstSchema is driven by the schema, so an upstream change is honored', () => {
    // a schema that adds a constraint is enforced without touching this file
    expect(validateAgainstSchema({ name: 'a' }, { type: 'object', properties: { name: { type: 'string', minLength: 3 } } })).toEqual([
      'plugin.json.name: shorter than 3',
    ])
  })
  it('fails when the Claude copy diverges from the root beyond $schema', async () => {
    const problems = await assertPortableManifest([
      ...rootManifest(valid),
      { path: 'plugins/guren/.claude-plugin/plugin.json', content: JSON.stringify({ name: 'guren', version: '9.9.9' }) },
    ])
    expect(problems.some((p) => p.includes('differs from the root manifest'))).toBe(true)
  })
})

describe('claude plugin validate', () => {
  const haveClaude = Bun.spawnSync(['sh', '-c', 'command -v claude'], {}).success

  it.skipIf(!haveClaude)('passes on the real rendered payload — the community pipeline runs this same check', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'guren-catalog-test-'))
    try {
      await writeCatalog(dir)
      expect(await claudePluginValidate(dir)).toEqual({ kind: 'pass' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it.skipIf(!haveClaude)('reports fail, not unavailable, when the manifest is broken', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'guren-catalog-test-'))
    try {
      await writeCatalog(dir)
      // an unrecognized field is what --strict turns from warning into error
      await writeFile(join(dir, 'plugins/guren/.claude-plugin/plugin.json'), JSON.stringify({ name: 'guren', bogusField: 1 }), 'utf8')
      const outcome = await claudePluginValidate(dir)
      expect(outcome.kind).toBe('fail')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

/**
 * The changeset gate itself, which needs real commits to diff: a repository per
 * case. The fixture only carries what the gate reads — the paths in
 * `CATALOG_INPUTS`, the manifest's `version`, and `.changeset/` — so the
 * templates here are one line each.
 */
describe('audit: changeset gate', () => {
  let scratch: string
  let repoCount = 0

  beforeAll(async () => {
    scratch = await mkdtemp(join(tmpdir(), 'guren-catalog-gate-'))
  })
  afterAll(async () => {
    await rm(scratch, { recursive: true, force: true })
  })

  /**
   * Hardened against the machine it runs on: a global `core.hooksPath` reaches
   * repositories created here, a global `commit.gpgsign` would make a commit
   * *prompt* (and bun:test charges a hang to the following test), and a CI
   * runner has no committer identity to inherit.
   */
  const HERMETIC = [
    '-c', 'core.hooksPath=',
    '-c', 'commit.gpgsign=false',
    '-c', 'user.name=Guren gate test',
    '-c', 'user.email=gate-test@guren.dev',
  ]

  function git(repo: string, ...args: string[]): string {
    const proc = Bun.spawnSync(['git', ...HERMETIC, ...args], { cwd: repo })
    if (!proc.success) {
      throw new Error(`git ${args.join(' ')} failed: ${proc.stderr.toString().trim()}`)
    }
    return proc.stdout.toString().trim()
  }

  /** A path under `scratch` no other case has used. */
  const newRepoDir = (suffix = '') => join(scratch, `repo-${++repoCount}${suffix}`)

  const manifest = (version: string, extra: Record<string, unknown> = {}) =>
    `${JSON.stringify({ name: '@guren/cli', version, ...extra }, null, 2)}\n`

  /** Write files (null deletes), then commit. Returns the new HEAD sha. */
  async function commit(repo: string, message: string, changes: Record<string, string | null>): Promise<string> {
    for (const [path, content] of Object.entries(changes)) {
      const full = join(repo, path)
      if (content === null) {
        await rm(full, { force: true })
        continue
      }
      await mkdir(dirname(full), { recursive: true })
      await writeFile(full, content, 'utf8')
    }
    git(repo, 'add', '-A')
    git(repo, 'commit', '--quiet', '-m', message)
    return git(repo, 'rev-parse', 'HEAD')
  }

  /**
   * The state before the change under test: a CLI manifest, a catalog template,
   * an empty `.changeset/`. Returns the repo and the sha to use as the base.
   */
  async function baseRepo(version = '2.7.1'): Promise<{ repo: string; base: string }> {
    const repo = newRepoDir()
    await mkdir(repo, { recursive: true })
    git(repo, 'init', '--quiet', '--initial-branch=main')
    const base = await commit(repo, 'base', {
      [CLI_MANIFEST]: manifest(version),
      'packages/cli/templates/agent-catalog/README.md.tpl': 'before\n',
      '.changeset/README.md': 'changesets live here\n',
    })
    return { repo, base }
  }

  const CHANGESET = '---\n"@guren/cli": patch\n---\n\ncatalog wording\n'
  const CHANGESET_FILE = '.changeset/tidy-pandas-shout.md'
  const TEMPLATE = 'packages/cli/templates/agent-catalog/README.md.tpl'

  /** The feature PR: a catalog template edit, with or without its changeset. */
  const rewordCatalog = (repo: string, withChangeset: boolean) =>
    commit(repo, 'reword the catalog', {
      [TEMPLATE]: 'after\n',
      ...(withChangeset ? { [CHANGESET_FILE]: CHANGESET } : {}),
    })

  /** What `changeset version` commits: the bump, and the changeset consumed. */
  const versionPackages = (repo: string, version: string) =>
    commit(repo, `chore: version packages to ${version}`, {
      [CLI_MANIFEST]: manifest(version),
      [CHANGESET_FILE]: null,
    })

  it('passes when nothing it watches changed', async () => {
    const { repo, base } = await baseRepo()
    await commit(repo, 'unrelated', { 'web/index.md': 'docs\n' })
    expect(await assertChangesetGate(base, repo)).toEqual([])
  })

  it('fails on a catalog change with no @guren/cli changeset', async () => {
    const { repo, base } = await baseRepo()
    await rewordCatalog(repo, false)
    const problems = await assertChangesetGate(base, repo)
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('README.md.tpl')
    expect(problems[0]).toContain('@guren/cli')
  })

  it('passes on a catalog change that carries one — the rule a feature PR can satisfy', async () => {
    const { repo, base } = await baseRepo()
    await rewordCatalog(repo, true)
    expect(await assertChangesetGate(base, repo)).toEqual([])
  })

  it('passes when the CLI version moved, even with a catalog change in the same range', async () => {
    // A catalog change with its changeset, then the `changeset version` commit
    // that consumes it: no changeset survives in the tree to be found, yet
    // nothing here can publish under an unchanged version (2.7.1 → 2.8.0).
    const { repo, base } = await baseRepo('2.7.1')
    await rewordCatalog(repo, true)
    await versionPackages(repo, '2.8.0')
    expect(await assertChangesetGate(base, repo)).toEqual([])
  })

  it('passes on the release commit whose only touched input is the manifest', async () => {
    // One input touched and the version moved. Without this case a rule reading
    // `touched.length > 1 && baseVersion !== headVersion` would satisfy every
    // other test here and turn every plain release commit red.
    const { repo, base } = await baseRepo('2.7.1')
    await versionPackages(repo, '2.8.0')
    expect(await assertChangesetGate(base, repo)).toEqual([])
  })

  it('reads the base version from the merge base, not from a base that moved on', async () => {
    // A branch that forked before a release: reading the base *tip* would see
    // 2.7.1 vs 2.8.0 and exempt a catalog change that publishes under an
    // unchanged version.
    const { repo, base } = await baseRepo('2.7.1')
    git(repo, 'checkout', '--quiet', '-b', 'feature')
    await rewordCatalog(repo, false)
    git(repo, 'checkout', '--quiet', 'main')
    await versionPackages(repo, '2.8.0')
    git(repo, 'checkout', '--quiet', 'feature')
    // the premise: the base ref's tip and the merge base disagree about the version
    expect(git(repo, 'show', `main:${CLI_MANIFEST}`)).toContain('2.8.0')
    expect(git(repo, 'merge-base', 'main', 'HEAD')).toBe(base)

    const problems = await assertChangesetGate('main', repo)
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('README.md.tpl')
  })

  it('fails on a manifest edit that does not move the version', async () => {
    // A manifest change is not a version change: this one publishes the payload
    // under 2.7.1 all over again.
    const { repo, base } = await baseRepo('2.7.1')
    await commit(repo, 'add a keyword', {
      [CLI_MANIFEST]: manifest('2.7.1', { keywords: ['guren'] }),
    })
    const problems = await assertChangesetGate(base, repo)
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain(CLI_MANIFEST)
  })

  it('does not exempt a version it could not read, and says so', async () => {
    // No manifest on the base side, so the comparison cannot be made and the
    // exemption is not granted: an unavailable check is not a green one.
    const repo = newRepoDir()
    await mkdir(repo, { recursive: true })
    git(repo, 'init', '--quiet', '--initial-branch=main')
    const base = await commit(repo, 'base without a CLI package', { 'web/index.md': 'docs\n' })
    await commit(repo, 'add the CLI and a catalog template', {
      [CLI_MANIFEST]: manifest('2.7.1'),
      [TEMPLATE]: 'after\n',
    })
    const problems = await assertChangesetGate(base, repo)
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('could not be read')

    // …but it is not a red on its own: a changeset still satisfies the gate,
    // so an unreadable version cannot fail a PR that did the right thing.
    await commit(repo, 'add the changeset', { [CHANGESET_FILE]: CHANGESET })
    expect(await assertChangesetGate(base, repo)).toEqual([])
  })

  it('falls back to a two-dot diff when there is no merge base', async () => {
    // A shallow CI checkout: the base was fetched by SHA to depth 1, so it
    // shares no history with HEAD and `git merge-base` has no answer. The
    // fallback must be the base tip; an empty left side diffs HEAD against
    // itself and passes this gate on every such run.
    const { repo, base } = await baseRepo()
    git(repo, 'checkout', '--quiet', '--orphan', 'unrelated')
    await commit(repo, 'unrelated root', {
      [CLI_MANIFEST]: manifest('2.7.1'),
      [TEMPLATE]: 'after\n',
    })
    expect(Bun.spawnSync(['git', 'merge-base', base, 'HEAD'], { cwd: repo }).success).toBe(false)
    const emptyLeftSide = Bun.spawnSync(['git', 'diff', '--name-only', '..HEAD'], { cwd: repo })
    expect(emptyLeftSide.success).toBe(true)
    expect(emptyLeftSide.stdout.toString().trim()).toBe('')
    const problems = await assertChangesetGate(base, repo)
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('README.md.tpl')
  })

  it('exempts the release commit through a shallow-fetched base ref — the shape CI runs', async () => {
    // The push event, reproduced: no merge base, so the gate diffs against the
    // ref name and must read `packages/cli/package.json` out of it. Nothing else
    // exercises `git show <shallow-ref>:<path>`, and every release commit would
    // be red if it could not resolve.
    const { repo: origin, base } = await baseRepo('2.7.1')
    await rewordCatalog(origin, true)
    await versionPackages(origin, '2.8.0')
    // servers refuse a by-SHA want unless they allow it; GitHub does
    git(origin, 'config', 'uploadpack.allowAnySHA1InWant', 'true')

    const shallow = newRepoDir('-shallow')
    git(scratch, 'clone', '--quiet', '--depth', '1', `file://${origin}`, shallow)
    git(shallow, 'fetch', '--no-tags', '--depth=1', 'origin', `${base}:refs/audit-base`)
    expect(Bun.spawnSync(['git', 'merge-base', 'refs/audit-base', 'HEAD'], { cwd: shallow }).success).toBe(false)

    expect(await assertChangesetGate('refs/audit-base', shallow)).toEqual([])
  })

  it('reports a base ref it cannot resolve rather than passing', async () => {
    const { repo } = await baseRepo()
    const problems = await assertChangesetGate('refs/does-not-exist', repo)
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('could not diff against refs/does-not-exist')
  })
})
