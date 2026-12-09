import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { chmod, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { diffPublished, renderCatalog } from './build-agent-catalog.ts'
import { isPublishRepo } from './publish-agent-catalog.ts'
import { repoRoot } from './workspace-packages.ts'

/**
 * The publish script end to end, against a local bare repository standing in for
 * gurenjs/agent-skills. Three outcomes it must tell apart: a first publish, a
 * same-version re-run that is a no-op *success*, and a same-version re-run whose
 * bytes differ. Kept at scripts level because the value under test is the git
 * choreography, which needs a real repository.
 */

const script = join(repoRoot, 'scripts', 'publish-agent-catalog.ts')

/**
 * How every case starts the script. argv[0] is this bun, not whatever `bun` PATH
 * resolves to, so a case may hand the script a PATH that is missing tools. Without
 * `--no-env-file` the child loads an `.env` or `.env.test` in the checkout, which
 * hands it back the version override `beforeAll` took out of this process.
 */
const publishCommand = [process.execPath, '--no-env-file', script]

/**
 * For a case that publishes more than once: each publish is a child bun that renders
 * and audits the whole catalog, seconds apiece, against bun:test's 5 s default.
 */
const SEVERAL_PUBLISHES_MS = 30_000

/** Sorted as `git ls-files` lists the paths it is compared with. */
const renderedPaths = async () => (await renderCatalog()).map((f) => f.path).sort()

/**
 * A CI runner has no `user.email` and a hostname of `(none)`, so git can
 * auto-detect no identity and every commit would fail there while passing on a
 * maintainer's laptop.
 */
const gitIdentity = {
  GIT_AUTHOR_NAME: 'Guren publish test',
  GIT_AUTHOR_EMAIL: 'publish-test@guren.dev',
  GIT_COMMITTER_NAME: 'Guren publish test',
  GIT_COMMITTER_EMAIL: 'publish-test@guren.dev',
}

/**
 * The validator gate stood down: `claude` is not on a CI runner's PATH, and the
 * refusal that causes has its own test below rather than conditioning all the
 * others.
 */
function run(remote: string, extraEnv: Record<string, string> = {}, ...args: string[]) {
  return spawnPublish(remote, extraEnv, ['--yes', '--skip-validate', ...args])
}

function spawnPublish(remote: string, extraEnv: Record<string, string>, args: string[]) {
  const proc = Bun.spawnSync([...publishCommand, ...args], {
    cwd: repoRoot,
    env: { ...process.env, GIT_CONFIG_GLOBAL: childGitConfig, ...gitIdentity, GUREN_AGENT_SKILLS_REMOTE: remote, ...extraEnv },
  })
  return {
    code: proc.exitCode,
    out: (proc.stdout.toString() + proc.stderr.toString()).replace(/\[guren\/orm\][^\n]*\n/gu, ''),
  }
}

/**
 * Every git call this file makes, hardened against the machine it runs on: a global
 * `core.hooksPath` reaches repositories created here (a fresh clone's `post-checkout`
 * runs before any assertion), a global `commit.gpgsign` would make a commit prompt and
 * bun:test charges a hang to the following test, and a CI runner has no committer
 * identity to inherit. The same four flags guard build-agent-catalog.test.ts.
 */
const HERMETIC = [
  '-c', 'core.hooksPath=',
  '-c', 'commit.gpgsign=false',
  '-c', 'user.name=Guren publish test',
  '-c', 'user.email=publish-test@guren.dev',
]

function git(cwd: string, ...args: string[]): string {
  const proc = Bun.spawnSync(['git', ...HERMETIC, ...args], { cwd })
  return proc.stdout.toString().trim()
}

let scratch: string
/**
 * The global git configuration the *child* runs see: `HERMETIC` cannot reach
 * them, and the script is right not to force signing off, so a neutral
 * configuration is the test's to supply. A file rather than `/dev/null` because
 * it is where a hostile global configuration would be written; the three tests
 * that do so inject through `GIT_CONFIG_*` instead.
 */
let childGitConfig: string

/**
 * A bare repo with one placeholder commit on main, like the real one had. One per
 * case: a remote two cases share makes each depend on which ran before it.
 */
async function seedRemote(name: string): Promise<string> {
  const remote = join(scratch, name)
  git(scratch, 'init', '--quiet', '--bare', '--initial-branch=main', remote)
  const seed = join(scratch, `${name}-seed`)
  git(scratch, 'clone', '--quiet', remote, seed)
  await Bun.write(join(seed, 'README.md'), 'placeholder\n')
  await Bun.write(join(seed, 'STALE.md'), 'a file the publish must remove\n')
  git(seed, 'add', '-A')
  git(seed, 'commit', '--quiet', '-m', 'seed')
  git(seed, 'push', '--quiet', 'origin', 'main')
  return remote
}

async function publishedRemote(name: string): Promise<string> {
  const remote = await seedRemote(name)
  const first = run(remote)
  if (first.code !== 0) throw new Error(`Could not publish to ${name} to set the case up:\n${first.out}`)
  return remote
}

/**
 * `GUREN_CATALOG_VERSION_OVERRIDE` as it stood when this file began, put back in
 * `afterAll`. Unset while the file runs: the child publishes inherit it, and
 * `renderCatalog()` and `diffPublished()` read it in this process, so a case that
 * passes none would otherwise be about a version the checkout does not have.
 */
let ambientVersionOverride: string | undefined

beforeAll(async () => {
  ambientVersionOverride = process.env.GUREN_CATALOG_VERSION_OVERRIDE
  delete process.env.GUREN_CATALOG_VERSION_OVERRIDE
  scratch = await mkdtemp(join(tmpdir(), 'guren-publish-test-'))
  childGitConfig = join(scratch, 'child-gitconfig')
  await Bun.write(childGitConfig, '[commit]\n\tgpgsign = false\n')
})

afterAll(async () => {
  if (ambientVersionOverride !== undefined) process.env.GUREN_CATALOG_VERSION_OVERRIDE = ambientVersionOverride
  await rm(scratch, { recursive: true, force: true })
})

describe('isPublishRepo', () => {
  // Unit tested because the guard using it cannot be mutation tested: making it
  // answer wrongly, with the override set, publishes to the real repository.
  it('recognizes the real repository however it is addressed', () => {
    for (const remote of [
      'git@github.com:gurenjs/agent-skills.git',
      'https://github.com/gurenjs/agent-skills.git',
      'https://github.com/gurenjs/agent-skills',
      'ssh://git@github.com/GurenJS/Agent-Skills.git',
    ]) {
      expect(isPublishRepo(remote)).toBe(true)
    }
  })

  it('never mistakes a local path for it, however the path is spelled', () => {
    for (const remote of [
      '/tmp/gurenjs/agent-skills.git',
      './gurenjs/agent-skills.git',
      'file:///tmp/gurenjs/agent-skills.git',
      'git@github.com:gurenjs/agent-skills-fork.git',
      'https://example.com/gurenjs/agent-skills.git',
    ]) {
      expect(isPublishRepo(remote)).toBe(false)
    }
  })
})

describe('publish-agent-catalog', () => {
  it('refuses to publish when claude plugin validate could not run', async () => {
    // A PATH with no `claude` on it. Publish is the last gate before users, so an
    // unavailable validator refuses rather than warns; only --skip-validate (which
    // every other test here passes) overrides that.
    const remote = await seedRemote('unvalidated.git')
    const result = spawnPublish(remote, { PATH: '/usr/bin:/bin' }, ['--yes'])
    expect(result.code).toBe(1)
    expect(result.out).toContain('claude plugin validate could not run')
    expect(result.out).toContain('--skip-validate')
    // it refused before cloning: the remote is still just the seed commit
    const check = join(scratch, 'check-refused')
    git(scratch, 'clone', '--quiet', remote, check)
    expect(git(check, 'rev-list', '--count', 'main')).toBe('1')
  })

  it('first publish replaces the tracked tree and pushes a fast-forward commit', async () => {
    const remote = await seedRemote('first.git')
    const result = run(remote)
    expect(result.code).toBe(0)
    expect(result.out).toContain('Publishing @guren/cli')
    expect(result.out).toContain('Published:')

    const check = join(scratch, 'check1')
    git(scratch, 'clone', '--quiet', remote, check)
    const files = git(check, 'ls-files').split('\n').sort()
    expect(files).toContain('plugins/guren/plugin.json')
    expect(files).toContain('plugins/guren/skills/guren-new-app/SKILL.md')
    expect(files).toContain('.claude-plugin/marketplace.json')
    // the placeholder-era file the publish does not render is gone
    expect(files).not.toContain('STALE.md')
    // history is linear: seed + publish, no force
    expect(git(check, 'rev-list', '--count', 'main')).toBe('2')
    expect(git(check, 'log', '-1', '--format=%s')).toMatch(/^Publish @guren\/cli \d/u)
    // the checkout's version, whatever override this process was started with
    const manifest = JSON.parse(await Bun.file(join(check, 'plugins/guren/plugin.json')).text())
    const cli = JSON.parse(await Bun.file(join(repoRoot, 'packages/cli/package.json')).text())
    expect(manifest.version).toBe(cli.version)
  })

  it('the drift check is green right after a publish and reports drift against a stale remote', async () => {
    // right after a publish, published == rendered
    const remote = await publishedRemote('drift-check.git')
    const fresh = await diffPublished(remote)
    expect(fresh.code).toBe(0)
    // and against a remote that only has the seed, every file is missing
    const stale = join(scratch, 'stale.git')
    git(scratch, 'clone', '--quiet', '--bare', remote, stale)
    git(stale, 'update-ref', 'refs/heads/main', 'main~1')
    const drift = await diffPublished(stale)
    expect(drift.code).toBe(1)
    expect(drift.report).toContain('missing in published: plugins/guren/plugin.json')
    expect(drift.report).toContain('extra in published: STALE.md')
    // an unreachable remote is neither pass nor fail
    const gone = await diffPublished(join(scratch, 'does-not-exist.git'))
    expect(gone.code).toBe(2)
  }, SEVERAL_PUBLISHES_MS)

  it('a second, higher version publishes over the populated tree without nesting directories', async () => {
    // `cp -R plugins clone/plugins` nests into clone/plugins/plugins/ once the
    // destination exists, which it does on every publish after the first
    const remote = await publishedRemote('second-version.git')
    const result = run(remote, { GUREN_CATALOG_VERSION_OVERRIDE: '99.0.0' })
    expect(result.code).toBe(0)
    expect(result.out).toContain('Publishing @guren/cli 99.0.0')
    expect(result.out).toContain('Published:')

    const check = join(scratch, 'check-v2')
    git(scratch, 'clone', '--quiet', remote, check)
    const files = git(check, 'ls-files').split('\n').sort()
    expect(files.filter((f) => f.startsWith('plugins/plugins/'))).toEqual([])
    expect(files.filter((f) => f.startsWith('.claude-plugin/.claude-plugin/'))).toEqual([])
    expect(files).toContain('plugins/guren/plugin.json')
    const manifest = JSON.parse(await Bun.file(join(check, 'plugins/guren/plugin.json')).text())
    expect(manifest.version).toBe('99.0.0')
    // exactly the rendered set, nothing extra
    expect(files).toEqual(await renderedPaths())
    expect(git(check, 'rev-list', '--count', 'main')).toBe('3')
  }, SEVERAL_PUBLISHES_MS)

  it('publishes a file at a path the published tree holds as a directory', async () => {
    // Removing the tracked files leaves `LICENSE/third-party/` behind as empty
    // directories, and writing the rendered `LICENSE` onto one fails with EISDIR
    const remote = await publishedRemote('dir-to-file.git')
    const edit = join(scratch, 'dir-to-file-edit')
    git(scratch, 'clone', '--quiet', remote, edit)
    git(edit, 'rm', '--quiet', 'LICENSE')
    await Bun.write(join(edit, 'LICENSE', 'third-party', 'NOTICE.txt'), 'a directory where the catalog renders a file\n')
    git(edit, 'add', '-A')
    git(edit, 'commit', '--quiet', '-m', 'LICENSE becomes a directory')
    git(edit, 'push', '--quiet', 'origin', 'main')

    const result = run(remote)
    expect(result.out).not.toContain('EISDIR')
    expect(result.code).toBe(0)
    // not the no-op path: the hand edit reached the remote and was replaced
    expect(result.out).toContain('Published:')

    const check = join(scratch, 'check-dir-to-file')
    git(scratch, 'clone', '--quiet', remote, check)
    const files = git(check, 'ls-files').split('\n').sort()
    expect(files).toEqual(await renderedPaths())
    expect(await Bun.file(join(check, 'LICENSE')).text()).toBe(await Bun.file(join(repoRoot, 'LICENSE')).text())
  }, SEVERAL_PUBLISHES_MS)

  it('same version, different content republishes (a LICENSE or wording change), with a warning', async () => {
    // simulate a drifted publish: overwrite one published file, keep the version
    const remote = await publishedRemote('same-version-drift.git')
    const drift = join(scratch, 'drift')
    git(scratch, 'clone', '--quiet', remote, drift)
    await Bun.write(join(drift, 'README.md'), 'someone hand-edited this\n')
    git(drift, 'commit', '--quiet', '-am', 'hand edit')
    git(drift, 'push', '--quiet', 'origin', 'main')

    // byte-only drift, the same-version case the drift job exists for: every
    // path is present and one file's contents differ
    const byteDrift = await diffPublished(remote)
    expect(byteDrift.code).toBe(1)
    expect(byteDrift.report).toContain('differs: README.md')
    expect(byteDrift.report).not.toContain('missing in published')

    const result = run(remote)
    expect(result.code).toBe(0)
    expect(result.out).toContain('already published but the tree differs; republishing')
    expect(result.out).toContain('Published:')
    const check = join(scratch, 'check-drift')
    git(scratch, 'clone', '--quiet', remote, check)
    expect(await Bun.file(join(check, 'README.md')).text()).not.toContain('hand-edited')
  }, SEVERAL_PUBLISHES_MS)

  it('a re-run on the same version is a no-op success, not a failure', async () => {
    const remote = await publishedRemote('rerun.git')
    const check = join(scratch, 'check2')
    git(scratch, 'clone', '--quiet', remote, check)
    const before = git(check, 'rev-list', '--count', 'main')
    expect(before).toBe('2')

    const result = run(remote)
    expect(result.code).toBe(0)
    expect(result.out).toContain('byte-identical to what is published; nothing to do')
    expect(result.out).not.toContain('Published:')
    const check2 = join(scratch, 'check2b')
    git(scratch, 'clone', '--quiet', remote, check2)
    expect(git(check2, 'rev-list', '--count', 'main')).toBe(before)
  }, SEVERAL_PUBLISHES_MS)

  it('--dry-run against a stale remote shows the diff and pushes nothing', async () => {
    // a remote holding only the seed commit, so there is a full publish's worth
    // of diff to show
    const remote = await seedRemote('dry-run.git')

    const result = run(remote, {}, '--dry-run')
    expect(result.code).toBe(0)
    expect(result.out).toContain('--dry-run: not committing or pushing.')
    expect(result.out).toMatch(/\d+ files? changed/u)
    expect(result.out).toContain('plugins/guren/plugin.json')
    // the patch, not only the stat: a stat cannot show what the replacement
    // text of a same-version wording change actually says
    expect(result.out).toMatch(/^\+.*guren/mu)
    const check = join(scratch, 'check3')
    git(scratch, 'clone', '--quiet', remote, check)
    expect(git(check, 'rev-list', '--count', 'main')).toBe('1')
  })

  it('a global gitignore cannot thin the published tree', async () => {
    // core.excludesFile applies inside the clone, so a plain `git add -A` stages
    // whatever the global ignores leave: ten audited files, six published
    const remote = await seedRemote('excludes.git')
    const excludes = join(scratch, 'global-excludes')
    await Bun.write(excludes, '*.md\n')
    const result = run(remote, {
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'core.excludesFile',
      GIT_CONFIG_VALUE_0: excludes,
    })

    expect(result.code).toBe(0)
    const check = join(scratch, 'check-excludes')
    git(scratch, 'clone', '--quiet', remote, check)
    const files = git(check, 'ls-files').split('\n').sort()
    expect(files).toContain('plugins/guren/skills/guren-new-app/SKILL.md')
    expect(files).toContain('README.md')
    expect(files).toEqual(await renderedPaths())
  })

  it('refuses to publish a tree a clean filter rewrote on its way into the index', async () => {
    // core.attributesFile is global too, and a clean filter rewrites bytes
    // between the tree that passed the audit and the tree that gets pushed
    const remote = await seedRemote('filtered.git')
    const attributes = join(scratch, 'global-attributes')
    await Bun.write(attributes, '*.md filter=upcase\n')
    const result = run(remote, {
      GIT_CONFIG_COUNT: '2',
      GIT_CONFIG_KEY_0: 'core.attributesFile',
      GIT_CONFIG_VALUE_0: attributes,
      GIT_CONFIG_KEY_1: 'filter.upcase.clean',
      GIT_CONFIG_VALUE_1: 'tr a-z A-Z',
    })

    expect(result.code).toBe(1)
    expect(result.out).toContain('the staged tree is not the tree that was audited')
    expect(result.out).toContain('staged bytes differ from the rendered bytes')
    const check = join(scratch, 'check-filtered')
    git(scratch, 'clone', '--quiet', remote, check)
    expect(git(check, 'rev-list', '--count', 'main')).toBe('1')
  })

  it('refuses to push onto a remote that moved after this run cloned it', async () => {
    // The prompt is the one moment a test can move the remote out from under a
    // run that has cloned it. A rollback is the dangerous shape: the new commit
    // is still a fast-forward from the rewound tip, so a plain push would restore
    // the history somebody just removed.
    const remote = await seedRemote('moved.git')
    expect(run(remote).code).toBe(0)
    const proc = Bun.spawn([...publishCommand, '--skip-validate'], {
      cwd: repoRoot,
      env: { ...process.env, GIT_CONFIG_GLOBAL: childGitConfig, ...gitIdentity, GUREN_AGENT_SKILLS_REMOTE: remote, GUREN_CATALOG_VERSION_OVERRIDE: '99.0.0' },
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const reader = proc.stdout.getReader()
    let seen = ''
    while (!seen.includes('Push this to')) {
      const { value, done } = await reader.read()
      if (done) break
      seen += new TextDecoder().decode(value)
    }
    reader.releaseLock()
    expect(seen).toContain('Push this to')

    // roll the remote back while the run waits for an answer
    const rewind = join(scratch, 'moved-rewind')
    git(scratch, 'clone', '--quiet', remote, rewind)
    const seedSha = git(rewind, 'rev-list', '--max-parents=0', 'main')
    git(rewind, 'reset', '--quiet', '--hard', seedSha)
    git(rewind, 'push', '--quiet', '--force', 'origin', 'main')

    proc.stdin.write('y\n')
    proc.stdin.end()
    const code = await proc.exited
    const out = seen + (await new Response(proc.stderr).text())

    expect(code).toBe(1)
    expect(out).toContain('the remote moved since this run cloned it')
    // the rollback stands: still one commit, not the restored history
    const check = join(scratch, 'check-moved')
    git(scratch, 'clone', '--quiet', remote, check)
    expect(git(check, 'rev-list', '--count', 'main')).toBe('1')
  }, SEVERAL_PUBLISHES_MS)

  it('runs no hook the maintainer has configured globally', async () => {
    // core.hooksPath is global, so it applies to this fresh clone too, and
    // its hooks run at the moments the provenance guarantee depends on:
    // post-checkout after the clone, pre-commit between the staged-tree check
    // and the tree that gets committed, post-commit before the push
    const hooks = join(scratch, 'global-hooks')
    await mkdir(hooks, { recursive: true })
    const marker = join(scratch, 'hook-ran')
    for (const hook of ['post-checkout', 'pre-commit', 'post-commit']) {
      await Bun.write(join(hooks, hook), `#!/bin/sh\necho ${hook} >> ${marker}\n`)
      await chmod(join(hooks, hook), 0o755)
    }
    const remote = await seedRemote('hooked.git')

    const result = run(remote, {
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'core.hooksPath',
      GIT_CONFIG_VALUE_0: hooks,
    })

    expect(result.code).toBe(0)
    expect(result.out).toContain('Published:')
    expect(await Bun.file(marker).exists()).toBe(false)
  })

  it('refuses the generator version override against the real remote', () => {
    // the override is a test hook. Left in a maintainer's environment it
    // would publish a version @guren/cli does not have, under the real name.
    // The remote is named rather than left empty: an empty one is falsy, so
    // it would also refuse under the older guard that only asked whether the
    // variable was set, and the test could not tell the two apart.
    const result = spawnPublish('https://github.com/gurenjs/agent-skills.git', { GUREN_CATALOG_VERSION_OVERRIDE: '99.0.0' }, [
      '--yes',
      '--skip-validate',
    ])

    expect(result.code).toBe(1)
    expect(result.out).toContain('GUREN_CATALOG_VERSION_OVERRIDE=99.0.0')
    // refused before it could reach the network at all
    expect(result.out).not.toContain('Could not clone')
  })

  it('allows the override against a local remote whose path merely reads like the real one', async () => {
    // the destination is decided by what the remote is, not by whether its
    // spelling contains the repository name: a bare repo under a directory
    // called gurenjs/agent-skills is a test remote
    await mkdir(join(scratch, 'gurenjs'), { recursive: true })
    const remote = await seedRemote(join('gurenjs', 'agent-skills.git'))
    const result = run(remote, { GUREN_CATALOG_VERSION_OVERRIDE: '99.0.0' })

    expect(result.code).toBe(0)
    expect(result.out).toContain('Publishing @guren/cli 99.0.0')
  })

  it('--skip-validate does not run the validator, rather than forgiving its verdict', async () => {
    // a `claude` on PATH that fails loudly if it is ever invoked. Without
    // --skip-validate the script would run it and refuse; with it, the
    // publish must not touch it at all.
    const bin = join(scratch, 'fake-bin')
    await mkdir(bin, { recursive: true })
    const marker = join(scratch, 'validator-was-run')
    await Bun.write(join(bin, 'claude'), `#!/bin/sh\ntouch ${marker}\necho 'validation failed' >&2\nexit 1\n`)
    await chmod(join(bin, 'claude'), 0o755)
    const remote = await seedRemote('skip-validate.git')

    const skipped = spawnPublish(remote, { PATH: `${bin}:${process.env.PATH ?? ''}` }, ['--yes', '--skip-validate'])
    expect(skipped.code).toBe(0)
    expect(await Bun.file(marker).exists()).toBe(false)

    // and without the flag the same fake validator refuses the publish
    const validated = spawnPublish(remote, { PATH: `${bin}:${process.env.PATH ?? ''}` }, ['--yes'])
    expect(validated.code).toBe(1)
    expect(validated.out).toContain('claude plugin validate --strict failed')
    expect(await Bun.file(marker).exists()).toBe(true)
  }, SEVERAL_PUBLISHES_MS)
})
