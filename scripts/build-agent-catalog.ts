/**
 * Render and audit the agent-catalog payload published to gurenjs/agent-skills (RFC 0011):
 * the on-ramp into the Claude Code plugin marketplace, the Agent Skills CLI and Agent Plugins
 * v1 clients. Sources live in `packages/cli/templates/agent-catalog/`; `--check` renders into a
 * temp dir (the payload is not committed, see the RFC) and asserts what the rendered text claims:
 * every `guren <command>` and `--flag` a skill names exists in the registry `packages/cli/src/commands.ts`
 * exports, every agent target is in `AGENT_TARGETS`, the minimum-CLI claim is not ahead of the
 * workspace version, and the root `plugin.json` fits the vendored (closed-root) Agent Plugins v1 schema.
 * `--check` also runs the changeset gate (`assertChangesetGate`); publish reruns every assertion on the tree it pushes.
 */
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import process from 'node:process'
import { AGENT_TARGETS } from '../packages/cli/src/agent-targets'
import { builtinSubCommands } from '../packages/cli/src/commands'
import { compareVersions } from '../packages/cli/src/codemods'
import { DATABASE_DRIVERS, RENDERING_MODES, getAppBlueprint, listAppBlueprints, usesDatabaseContainer } from '../packages/create-app/src/blueprints'
import { parseChangeset } from './smoke/core-semver-audit'
import { manifestAtRev, repoRoot, versionOf } from './workspace-packages'

const TEMPLATE_DIR = 'packages/cli/templates/agent-catalog'
/** Exported so the gate's tests name the manifest through the gate, not beside it. */
export const CLI_MANIFEST = 'packages/cli/package.json'
const LICENSE = 'LICENSE'

/**
 * `core.hooksPath` pointed at nothing, on every git command that creates or clones a
 * repository: a maintainer's global `core.hooksPath` (or an `init.templateDir`) applies to
 * the fresh clone, and the hook runs before this code has looked at a single file. The rest
 * of the maintainer's configuration stays: their credential helper and SSH setup are how
 * any of this reaches a remote. Shared with publish-agent-catalog so the rule has one copy.
 */
export const NO_HOOKS = ['-c', 'core.hooksPath=']

/**
 * The oldest `@guren/cli` whose `agent:init` accepts `--target`. The skills
 * tell users older CLIs need an upgrade for multi-agent installs. Asserted
 * `<=` the workspace version so it can never claim a future release.
 */
const MIN_CLI_FOR_TARGETS = '2.5.0'

const PORTABLE_SCHEMA_URL = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json'

/**
 * Everything the rendered payload derives from. The changeset gate watches
 * exactly this list, read from here so it cannot drift from what the
 * generator actually consumes.
 */
export const CATALOG_INPUTS = [
  `${TEMPLATE_DIR}/`, // templates, skills, and the vendored plugin.schema.json
  'scripts/build-agent-catalog.ts',
  'packages/cli/src/agent-targets.ts',
  CLI_MANIFEST,
  LICENSE,
] as const

interface RenderContext {
  cliVersion: string
  minCli: string
  targets: readonly string[]
}

export interface RenderedFile {
  /** Path relative to the payload root, POSIX. */
  path: string
  content: string
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

async function readContext(): Promise<RenderContext> {
  const cli = JSON.parse(await readFile(join(repoRoot, CLI_MANIFEST), 'utf8')) as { version?: string }
  if (!cli.version) {
    throw new Error(`${CLI_MANIFEST} has no version`)
  }
  // test hook only: lets the publish integration test render a second
  // version without editing packages/cli/package.json
  const cliVersion = process.env.GUREN_CATALOG_VERSION_OVERRIDE ?? cli.version
  return { cliVersion, minCli: MIN_CLI_FOR_TARGETS, targets: AGENT_TARGETS }
}

function substitute(template: string, ctx: RenderContext, portableSchema = false): string {
  return template
    .replaceAll('__CLI_VERSION__', ctx.cliVersion)
    .replaceAll('__MIN_CLI__', ctx.minCli)
    .replaceAll('__AGENT_TARGETS__', ctx.targets.map((t) => `\`${t}\``).join(', '))
    .replaceAll('__PORTABLE_SCHEMA__', portableSchema ? `\n  "$schema": "${PORTABLE_SCHEMA_URL}",` : '')
}

const TOKEN_RE = /__[A-Z][A-Z_]*__/u

async function loadTemplate(name: string): Promise<string> {
  return readFile(join(repoRoot, TEMPLATE_DIR, name), 'utf8')
}

/**
 * Every text file of a skill, POSIX paths relative to it. Dotfiles are left out:
 * a `.DS_Store` on a maintainer's disk is not part of the skill.
 */
async function skillFiles(dir: string, prefix = ''): Promise<string[]> {
  const found: string[] = []
  for (const entry of await readdir(join(dir, prefix), { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const path = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) found.push(...(await skillFiles(dir, path)))
    else if (entry.isFile()) found.push(path)
  }
  return found
}

/**
 * Files under `dir` that git does not track, ignored ones included. The render reads
 * the disk and a maintainer publishes from a working tree, so each would ship unreviewed.
 */
export function untrackedFiles(dir: string): string[] {
  const listed = Bun.spawnSync(['git', 'ls-files', '--others', '-z', '--', '.'], { cwd: dir })
  if (listed.exitCode !== 0) {
    throw new Error(`git ls-files failed in ${dir}: ${listed.stderr.toString().trim()}`)
  }
  return listed.stdout.toString().split('\0').filter(Boolean)
}

/** Every file of the payload, fully rendered. */
export async function renderCatalog(): Promise<RenderedFile[]> {
  const ctx = await readContext()
  const files: RenderedFile[] = []
  const add = (path: string, content: string): void => {
    const leftover = TOKEN_RE.exec(content)
    if (leftover) {
      throw new Error(`Unrendered token ${leftover[0]} in ${path}`)
    }
    files.push({ path, content })
  }

  const pluginRoot = 'plugins/guren'
  add('.claude-plugin/marketplace.json', substitute(await loadTemplate('marketplace.json.tpl'), ctx))
  add('README.md', substitute(await loadTemplate('README.md.tpl'), ctx))
  add('CONTRIBUTING.md', substitute(await loadTemplate('CONTRIBUTING.md.tpl'), ctx))
  add(`${pluginRoot}/README.md`, substitute(await loadTemplate('plugin-README.md.tpl'), ctx))
  // one manifest template, rendered twice: the portable Agent Plugins v1
  // manifest at the plugin root, and Claude Code's location without $schema
  const pluginTpl = await loadTemplate('plugin.json.tpl')
  add(`${pluginRoot}/plugin.json`, substitute(pluginTpl, ctx, true))
  add(`${pluginRoot}/.claude-plugin/plugin.json`, substitute(pluginTpl, ctx))

  const skillsDir = join(repoRoot, TEMPLATE_DIR, 'skills')
  const stray = untrackedFiles(skillsDir).filter((path) => !path.split('/').some((part) => part.startsWith('.')))
  if (stray.length > 0) {
    throw new Error(`Not tracked by git under ${TEMPLATE_DIR}/skills, so a publish would ship them unreviewed: ${stray.join(', ')}. Add or remove them.`)
  }
  for (const entry of await readdir(skillsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const names = await skillFiles(join(skillsDir, entry.name))
    if (!names.includes('SKILL.md')) {
      throw new Error(`${TEMPLATE_DIR}/skills/${entry.name} has no SKILL.md`)
    }
    for (const name of names) {
      const source = await readFile(join(skillsDir, entry.name, name), 'utf8')
      if (source.includes('\0')) {
        throw new Error(`${TEMPLATE_DIR}/skills/${entry.name}/${name} is not text; the catalog is written as UTF-8`)
      }
      // A skill's scripts and assets ship as written; only SKILL.md takes substitutions.
      add(`${pluginRoot}/skills/${entry.name}/${name}`, name === 'SKILL.md' ? substitute(source, ctx) : source)
    }
  }

  // LICENSE is copied, not templated: the published license can never
  // diverge from the framework's
  const license = await readFile(join(repoRoot, LICENSE), 'utf8')
  add('LICENSE', license)
  add(`${pluginRoot}/LICENSE`, license)

  return files.sort((a, b) => a.path.localeCompare(b.path))
}

/**
 * `files` lets a caller that has already rendered — `--check`, which audits
 * the payload before writing it for the validator — write that same array
 * instead of rendering a second one. Same tree either way; one render.
 */
export async function writeCatalog(outDir: string, files?: readonly RenderedFile[]): Promise<readonly RenderedFile[]> {
  files ??= await renderCatalog()
  for (const file of files) {
    const dest = join(outDir, file.path)
    await mkdir(dirname(dest), { recursive: true })
    await writeFile(dest, file.content, 'utf8')
  }
  return files
}

// ---------------------------------------------------------------------------
// Assertions
// ---------------------------------------------------------------------------

/**
 * A `guren <command> [--flags…]` occurrence: bare or after `bunx`, in a code
 * fence or inline. Captures the command and the rest of the line, from which
 * flags are read. Stops at the closing backtick of an inline span so prose
 * after it is not mistaken for flags.
 */
const GUREN_INVOCATION_RE = /\b(?:bunx\s+)?guren\s+(--version|[a-z][a-z0-9:-]*)([^\n`]*)/gu
const FLAG_RE = /(?:^|\s)--([a-z][a-z0-9-]*)/gu
/** Where one shell invocation ends and the next begins on the same line. */
const SHELL_SEPARATOR_RE = /\s*(?:&&|\|\||;|\|)\s*/u

type ArgsShape = Record<string, unknown> | undefined

async function declaredArgs(command: string): Promise<Set<string>> {
  const def = (builtinSubCommands as Record<string, { args?: ArgsShape | (() => ArgsShape | Promise<ArgsShape>) }>)[command]
  if (!def) return new Set()
  const args = typeof def.args === 'function' ? await def.args() : def.args
  const names = new Set<string>(Object.keys(args ?? {}))
  // every citty command accepts these two, undeclared
  names.add('help')
  names.add('version')
  return names
}

export async function assertCommandsAndFlags(files: readonly RenderedFile[]): Promise<string[]> {
  const registered = new Set(Object.keys(builtinSubCommands))
  const problems: string[] = []
  const flagCache = new Map<string, Set<string>>()
  for (const file of files) {
    if (!file.path.endsWith('.md')) continue
    for (const match of file.content.matchAll(GUREN_INVOCATION_RE)) {
      const [, command, restRaw] = match
      if (command === undefined || command.startsWith('<')) continue
      // `guren --version` is the root command's own flag, always accepted;
      // it is matched so the probe the harness skill relies on is at least
      // spelled as something the CLI has
      if (command === '--version') continue
      // flags belong to this invocation only up to the next shell separator;
      // `guren check && guren agent:init --target codex` must not hand
      // --target to check
      const rest = (restRaw ?? '').split(SHELL_SEPARATOR_RE)[0] ?? ''
      if (!registered.has(command)) {
        problems.push(`${file.path}: names \`guren ${command}\`, which the CLI does not register`)
        continue
      }
      let declared = flagCache.get(command)
      if (!declared) {
        declared = await declaredArgs(command)
        flagCache.set(command, declared)
      }
      for (const flag of rest.matchAll(FLAG_RE)) {
        const name = flag[1]
        if (name && !declared.has(name)) {
          problems.push(`${file.path}: \`guren ${command} --${name}\` — \`${command}\` declares no \`--${name}\``)
        }
      }
    }
  }
  return problems
}

export function assertTargets(files: readonly RenderedFile[]): string[] {
  // the rendered target list is a substitution of AGENT_TARGETS itself, so
  // the assertion is that no skill hand-names a target outside that set
  const known = new Set<string>(AGENT_TARGETS)
  const problems: string[] = []
  const targetListRe = /--target\s+([a-z,]+)/gu
  for (const file of files) {
    for (const match of file.content.matchAll(targetListRe)) {
      for (const t of (match[1] ?? '').split(',')) {
        if (t && t !== 'all' && !known.has(t)) {
          problems.push(`${file.path}: --target ${t} is not in AGENT_TARGETS`)
        }
      }
    }
  }
  return problems
}

const SETUP_OPTIONS = 'plugins/guren/skills/guren-new-app/assets/setup-options.json'
const SETUP_SCRIPT = 'plugins/guren/skills/guren-new-app/scripts/setup.ts'
const SETUP_PAGE = 'plugins/guren/skills/guren-new-app/assets/setup.html'
const QUOTED_FLAG_RE = /['"]--([a-z][a-z-]*)['"]/gu
const CREATE_APP_CLI = 'packages/create-app/src/cli.ts'

/**
 * The flags create-guren-app takes, from the `args` of its command in source: each
 * argument but the positional one, and `no-<name>` for a boolean, which citty reads as false.
 * Its `--help` is not read: consola prints none of it under NODE_ENV=test and
 * wraps each flag in backticks under CI, so the same check read three ways.
 */
function createAppFlags(): Set<string> | undefined {
  const cli = readFileSync(join(repoRoot, CREATE_APP_CLI), 'utf8')
  const start = cli.indexOf('\n  args: {')
  const end = cli.indexOf('\n  async run(')
  if (start === -1 || end <= start) return undefined
  const flags = new Set<string>()
  for (const [, name = '', type] of cli.slice(start, end).matchAll(/^ {4}([a-z]+): \{\r?\n {6}type: '([a-z]+)'/gmu)) {
    if (type === 'positional') continue
    flags.add(name)
    if (type === 'boolean') flags.add(`no-${name}`)
  }
  return flags.size > 0 ? flags : undefined
}

function setDifference(label: string, actual: readonly string[], expected: readonly string[]): string[] {
  const missing = expected.filter((value) => !actual.includes(value))
  const extra = actual.filter((value) => !expected.includes(value))
  const repeated = [...new Set(actual.filter((value, index) => actual.indexOf(value) !== index))]
  return [
    ...(repeated.length > 0 ? [`${SETUP_OPTIONS}: ${label} lists ${repeated.join(', ')} more than once`] : []),
    ...(missing.length > 0 ? [`${SETUP_OPTIONS}: ${label} lacks ${missing.join(', ')}, which create-guren-app offers`] : []),
    ...(extra.length > 0 ? [`${SETUP_OPTIONS}: ${label} offers ${extra.join(', ')}, which create-guren-app does not`] : []),
  ]
}

/**
 * The setup page restates create-guren-app's choices, since a plugin cannot import the
 * scaffolder: its option lists are held to the scaffolder's own, and every quoted `--flag`
 * of the script (the words of the command it prints) to the flags the scaffolder declares.
 * `readFlags` is injectable for the tests; flags that could not be read are a problem.
 */
export function assertSetupOptions(files: readonly RenderedFile[], readFlags: () => Set<string> | undefined = createAppFlags): string[] {
  const rendered = (path: string): RenderedFile | undefined => files.find((f) => f.path === path)
  const optionsFile = rendered(SETUP_OPTIONS)
  const script = rendered(SETUP_SCRIPT)
  if (!optionsFile || !script || !rendered(SETUP_PAGE)) {
    return [SETUP_OPTIONS, SETUP_SCRIPT, SETUP_PAGE].filter((path) => !rendered(path)).map((path) => `${path} was not rendered`)
  }

  type Entry = { value: string; pages?: boolean; auth?: string; container?: boolean }
  let options: Record<'blueprints' | 'databases' | 'modes' | 'agents', Entry[]>
  try {
    options = JSON.parse(optionsFile.content) as typeof options
  } catch (error) {
    return [`${SETUP_OPTIONS} is not valid JSON: ${(error as Error).message}`]
  }
  const values = (list: Entry[] | undefined): string[] => (list ?? []).map((entry) => entry.value)
  const known = new Set<string>(listAppBlueprints())

  const problems = [
    ...setDifference('blueprints', values(options.blueprints), listAppBlueprints()),
    ...setDifference('databases', values(options.databases), DATABASE_DRIVERS),
    ...setDifference('modes', values(options.modes), RENDERING_MODES),
    ...setDifference('agents', values(options.agents), AGENT_TARGETS),
  ]
  for (const entry of options.blueprints ?? []) {
    if (!known.has(entry.value)) continue
    const blueprint = getAppBlueprint(entry.value)
    // The order create-guren-app judges `--auth` in: a starter that ships auth, then one with no pages.
    const auth = blueprint.includesAuth ? 'included' : blueprint.apiOnly ? 'unavailable' : 'optional'
    if (entry.pages !== !blueprint.apiOnly) problems.push(`${SETUP_OPTIONS}: blueprint ${entry.value} has pages: ${String(entry.pages)}, the scaffolder says ${String(!blueprint.apiOnly)}`)
    if (entry.auth !== auth) problems.push(`${SETUP_OPTIONS}: blueprint ${entry.value} has auth: ${String(entry.auth)}, the scaffolder says ${auth}`)
  }
  for (const entry of options.databases ?? []) {
    if (!(DATABASE_DRIVERS as readonly string[]).includes(entry.value)) continue
    const container = usesDatabaseContainer(entry.value as (typeof DATABASE_DRIVERS)[number])
    if (entry.container !== container) problems.push(`${SETUP_OPTIONS}: database ${entry.value} has container: ${String(entry.container)}, the scaffolder says ${String(container)}`)
  }

  const flags = [...script.content.matchAll(QUOTED_FLAG_RE)].map((match) => match[1] ?? '')
  const declared = flags.length > 0 ? readFlags() : undefined
  if (flags.length === 0) {
    problems.push(`${SETUP_SCRIPT}: no quoted --flag found, so its command was not checked`)
  } else if (declared === undefined) {
    problems.push(`could not read the flags ${CREATE_APP_CLI} declares, so the setup page's flags were not checked`)
  } else {
    for (const flag of new Set(flags)) {
      if (!declared.has(flag)) problems.push(`${SETUP_SCRIPT}: prints \`create-guren-app --${flag}\`, which the scaffolder does not declare`)
    }
  }
  return problems
}

export async function assertMinCli(): Promise<string[]> {
  const ctx = await readContext()
  // `compareVersions` returns NaN when either side is not an exact version —
  // a range, a partial pin (a prerelease *is* exact, and orders normally).
  // `NaN > 0` is false, so a comparison that could not be made would
  // otherwise read as "not ahead" and pass the gate it exists to be.
  const order = compareVersions(ctx.minCli, ctx.cliVersion)
  if (Number.isNaN(order)) {
    return [`Cannot order MIN_CLI_FOR_TARGETS ${ctx.minCli} against the workspace @guren/cli ${ctx.cliVersion}`]
  }
  return order > 0
    ? [`MIN_CLI_FOR_TARGETS ${ctx.minCli} is ahead of the workspace @guren/cli ${ctx.cliVersion}`]
    : []
}

/**
 * Agent Plugins v1 `plugin.json` conformance, against the vendored schema.
 * The schema is small and closed, so it is enforced directly rather than via
 * a validator dependency; the vendored copy is read so a field added upstream
 * shows up as a diff here, not as a silent pass.
 */
/**
 * A validator for exactly the JSON Schema subset the vendored Agent Plugins schema uses:
 * `type`, `const`, `required`, `properties`, `additionalProperties`, `items`, `minLength`,
 * `maxLength`, `pattern`. Driven by the schema file rather than a hand-copied rule, so the
 * name pattern is the spec's own (`^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$`),
 * which admits `a-.b` where a stricter hand-written regex would not.
 */
type JsonSchema = {
  $id?: string
  type?: string
  const?: unknown
  required?: string[]
  properties?: Record<string, JsonSchema>
  // both forms are in use: `false` closes the root, and a schema constrains
  // every `extensions` namespace to an object
  additionalProperties?: boolean | JsonSchema
  items?: JsonSchema
  minLength?: number
  maxLength?: number
  pattern?: string
}

export function validateAgainstSchema(value: unknown, schema: JsonSchema, path = 'plugin.json'): string[] {
  const problems: string[] = []
  const typeOf = (v: unknown): string => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v)
  if (schema.type !== undefined && typeOf(value) !== schema.type) {
    return [`${path}: expected ${schema.type}, got ${typeOf(value)}`]
  }
  if (schema.const !== undefined && value !== schema.const) {
    problems.push(`${path}: must be ${JSON.stringify(schema.const)}`)
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) problems.push(`${path}: shorter than ${schema.minLength}`)
    if (schema.maxLength !== undefined && value.length > schema.maxLength) problems.push(`${path}: longer than ${schema.maxLength}`)
    if (schema.pattern !== undefined && !new RegExp(schema.pattern, 'u').test(value)) {
      problems.push(`${path}: "${value}" does not match ${schema.pattern}`)
    }
  }
  if (Array.isArray(value) && schema.items) {
    value.forEach((item, i) => problems.push(...validateAgainstSchema(item, schema.items!, `${path}[${i}]`)))
  }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>
    for (const key of schema.required ?? []) {
      if (!(key in obj)) problems.push(`${path}: missing required field "${key}"`)
    }
    const props = schema.properties ?? {}
    for (const [key, v] of Object.entries(obj)) {
      const sub = props[key]
      if (sub) {
        problems.push(...validateAgainstSchema(v, sub, `${path}.${key}`))
      } else if (schema.additionalProperties === false) {
        problems.push(`${path}: field "${key}" is not permitted (closed schema)`)
      } else if (typeof schema.additionalProperties === 'object') {
        // e.g. each `extensions` namespace must itself be an object
        problems.push(...validateAgainstSchema(v, schema.additionalProperties, `${path}.${key}`))
      }
    }
  }
  return problems
}

/**
 * Is the vendored file still the schema this rule thinks it is validating against? `{}` is
 * itself a valid JSON Schema that accepts every document, so a gutted or truncated copy
 * would turn this whole rule green rather than red. The constraints the rule leans on are
 * asserted before it trusts any of them: the spec's own `$id`, the closed root, and the
 * two required fields.
 */
export function schemaIdentityProblems(schema: JsonSchema): string[] {
  const problems: string[] = []
  if (schema.$id !== PORTABLE_SCHEMA_URL) {
    problems.push(`plugin.schema.json: $id is ${JSON.stringify(schema.$id)}, expected ${PORTABLE_SCHEMA_URL}`)
  }
  if (schema.additionalProperties !== false) problems.push('plugin.schema.json: the root is no longer a closed schema')
  for (const field of ['$schema', 'name']) {
    if (!(schema.required ?? []).includes(field)) problems.push(`plugin.schema.json: "${field}" is no longer required`)
  }
  return problems
}

export async function assertPortableManifest(files: readonly RenderedFile[]): Promise<string[]> {
  const schema = JSON.parse(await readFile(join(repoRoot, TEMPLATE_DIR, 'plugin.schema.json'), 'utf8')) as JsonSchema
  const identity = schemaIdentityProblems(schema)
  if (identity.length > 0) return identity
  const file = files.find((f) => f.path === 'plugins/guren/plugin.json')
  if (!file) return ['plugins/guren/plugin.json was not rendered']
  let manifest: Record<string, unknown>
  try {
    manifest = JSON.parse(file.content) as Record<string, unknown>
  } catch (error) {
    return [`plugins/guren/plugin.json is not valid JSON: ${(error as Error).message}`]
  }
  const problems = validateAgainstSchema(manifest, schema)
  // Claude's copy must be the same manifest minus $schema
  const claude = files.find((f) => f.path === 'plugins/guren/.claude-plugin/plugin.json')
  if (claude) {
    const c = JSON.parse(claude.content) as Record<string, unknown>
    const { $schema: _s, ...portableRest } = manifest
    if (JSON.stringify(c) !== JSON.stringify(portableRest)) {
      problems.push('plugins/guren/.claude-plugin/plugin.json differs from the root manifest beyond $schema')
    }
  }
  return problems
}

/**
 * Does this changeset's frontmatter release `pkg`? Only the `---`-delimited block is read, so
 * a package-looking line in the Markdown body does not count; keys may be quoted or bare. The
 * reading is `core-semver-audit.ts`'s, already as permissive as `@changesets/parse`: two regexes
 * for one file format is how two gates disagree about a release plan (the OKF parser in
 * packages/cli never sees package names). Throws on an unreadable changeset, which is not evidence of no release.
 */
export function changesetNames(source: string, pkg: string, file = 'changeset'): boolean {
  return parseChangeset(file, source).releases.has(pkg)
}

/**
 * Sources changed ⇒ a `@guren/cli` changeset is present, unless the CLI version itself
 * moved (the plugin's version is the CLI's, and a payload published under an unchanged
 * version is one every installed copy skips forever). Compared against `base` (a ref or
 * SHA); callers on shallow checkouts must fetch it first. `repo` is the function's subject,
 * not a test hook: the tests build throwaway repositories and point it at those.
 */
export async function assertChangesetGate(base: string, repo: string = repoRoot): Promise<string[]> {
  // Merge-base diff is precise, but a shallow CI checkout that fetched only the base SHA has none;
  // a base-tip diff can only over-report, so try precise, then safe. Resolved to one rev so the
  // version comparison below reads the same side as the file list: a stale branch's base tip may
  // carry a *newer* version than HEAD (harmless on CI, whose `push`/`pull_request` bases are fixed
  // commits). Empty merge-base output is a failure, not a rev: `git diff ..HEAD` diffs HEAD against itself and passes.
  const mergeBase = Bun.spawnSync(['git', 'merge-base', base, 'HEAD'], { cwd: repo })
  const diffBase = (mergeBase.success && mergeBase.stdout.toString().trim()) || base
  const diff = Bun.spawnSync(['git', 'diff', '--name-only', `${diffBase}..HEAD`], { cwd: repo })
  if (!diff.success) {
    return [`could not diff against ${base}: ${diff.stderr.toString().trim()} — fetch the base ref before running --check`]
  }
  const changed = diff.stdout.toString().split('\n').filter(Boolean)
  const touched = changed.filter((f) => CATALOG_INPUTS.some((input) => (input.endsWith('/') ? f.startsWith(input) : f === input)))
  if (touched.length === 0) return []

  // The version moved ⇒ exempt: the harm here is a payload published under an *unchanged* version,
  // so `changeset version`'s own commit is green whatever rides with it. Keyed on the version, never
  // a demand that a PR move one (feature PRs do not bump; RFC 0011 §5). The head side is the working
  // tree, as `.changeset/` and `renderCatalog` read it, and is read off disk rather than through
  // `readContext()`, so GUREN_CATALOG_VERSION_OVERRIDE cannot manufacture an exemption either.
  const baseVersion = versionOf(manifestAtRev(diffBase, CLI_MANIFEST, repo))
  const headVersion = versionOf(await readFile(join(repo, CLI_MANIFEST), 'utf8').catch(() => undefined))
  // Compared as strings, the claim being "the same version string": `compareVersions` is NaN
  // off an exact version and equates `1.0.0+build` with `1.0.0`, which publish as two payloads.
  if (baseVersion !== undefined && headVersion !== undefined && baseVersion !== headVersion) return []
  // A side that could not be read is not an exemption — that would be a
  // silent ungating living inside the audit, where the run still prints
  // "passed" and no CI annotation covers it. It falls through to the
  // changeset check instead, so a PR that has a changeset still passes, and
  // the reason is reported only when one is missing.

  const changesetDir = join(repo, '.changeset')
  let names: string[] = []
  try {
    names = (await readdir(changesetDir)).filter((n) => n.endsWith('.md') && n !== 'README.md')
  } catch {
    // no .changeset dir — fall through to the failure below
  }
  for (const name of names) {
    try {
      if (changesetNames(await readFile(join(changesetDir, name), 'utf8'), '@guren/cli', name)) return []
    } catch (error) {
      // an unreadable changeset is not evidence that no release was planned
      return [`could not read .changeset/${name}: ${error instanceof Error ? error.message : String(error)}`]
    }
  }
  const unreadable = [
    baseVersion === undefined ? `the base side (${diffBase})` : undefined,
    headVersion === undefined ? 'the working tree' : undefined,
  ].filter(Boolean)
  return [
    `catalog inputs changed (${touched.join(', ')}) but no .changeset/*.md names "@guren/cli". ` +
      'The plugin version is the CLI version and a payload published under an unchanged version is one every installed copy skips forever; add a @guren/cli changeset.' +
      (unreadable.length > 0
        ? ` The @guren/cli version could not be read on ${unreadable.join(' or ')}, so the version-moved exemption could not be evaluated.`
        : ''),
  ]
}

/**
 * `claude plugin validate --strict` on the rendered plugin and marketplace, the same check
 * the community-marketplace review pipeline runs; verified to run without authentication
 * (2026-08-18). Three outcomes, kept distinct: `pass`, `fail` (validation errors), and
 * `unavailable` (no `claude` on PATH, or it could not be spawned). An unavailable check is
 * not a green one; the caller decides whether to block on it, but it is never a pass.
 */
export type ValidateOutcome = { kind: 'pass' } | { kind: 'fail'; output: string } | { kind: 'unavailable'; reason: string }

export async function claudePluginValidate(payloadDir: string): Promise<ValidateOutcome> {
  const which = Bun.spawnSync(['sh', '-c', 'command -v claude'], {})
  if (!which.success) {
    return { kind: 'unavailable', reason: '`claude` is not on PATH' }
  }
  for (const target of [join(payloadDir, 'plugins', 'guren'), payloadDir]) {
    const run = Bun.spawnSync(['claude', 'plugin', 'validate', target, '--strict'], {})
    const output = run.stdout.toString() + run.stderr.toString()
    if (!run.success) {
      // distinguish "ran and found problems" from "could not run"
      if (/validation (failed|error)|✖|error/iu.test(output)) {
        return { kind: 'fail', output: output.trim() }
      }
      return { kind: 'unavailable', reason: output.trim() || `exit ${run.exitCode}` }
    }
  }
  return { kind: 'pass' }
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

/**
 * The derived-fact rules, as one call. `--check` and the publish script both
 * run exactly this over exactly the tree they are about to trust — one
 * implementation, so the two cannot audit different things.
 */
export async function auditRenderedFiles(files: readonly RenderedFile[]): Promise<string[]> {
  return [
    ...(await assertCommandsAndFlags(files)),
    ...assertTargets(files),
    ...assertSetupOptions(files),
    ...(await assertMinCli()),
    ...(await assertPortableManifest(files)),
  ]
}

/** 0 clean, 1 a rule failed, 2 the gate could not fully run. */
async function check(base: string | undefined, requireValidate: boolean): Promise<number> {
  const files = await renderCatalog()
  const problems = [
    ...(await auditRenderedFiles(files)),
    ...(base ? await assertChangesetGate(base) : []),
  ]
  if (problems.length > 0) {
    console.error(`agent-catalog audit failed:\n${problems.map((p) => `  ${p}`).join('\n')}`)
    return 1
  }

  // write the tree that was just audited — not a second render of it — and
  // validate that, then discard it. Provenance, and one render per run.
  const dir = await mkdtemp(join(tmpdir(), 'guren-agent-catalog-'))
  let outcome: ValidateOutcome
  try {
    await writeCatalog(dir, files)
    outcome = await claudePluginValidate(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
  if (outcome.kind === 'fail') {
    console.error(`claude plugin validate --strict failed:\n${outcome.output}`)
    return 1
  }
  if (outcome.kind === 'unavailable') {
    console.error(`claude plugin validate could not run: ${outcome.reason}`)
    if (requireValidate) {
      console.error('An unavailable check is not a green one; run with the Claude Code CLI on PATH, or without --require-validate to record this as informational.')
      return 2
    }
    console.log(`agent-catalog audit passed the derived-fact rules (${files.length} files rendered${base ? `, changeset gate vs ${base}` : ''}); manifest validation was unavailable.`)
    return 0
  }
  console.log(`agent-catalog audit passed (${files.length} files rendered${base ? `, changeset gate vs ${base}` : ''}; claude plugin validate --strict ok).`)
  return 0
}

/**
 * Is what gurenjs/agent-skills publishes the same tree this checkout renders? Read-only:
 * clones the public repo shallow, renders, and diffs. Backs the nightly drift job, the one
 * reminder a maintainer-run publish gets that it was forgotten. Exit 1 on drift with the
 * file list; exit 2 if the public repo could not be cloned (unavailable is not green).
 * Never writes anywhere but a temp dir.
 */
export async function diffPublished(remote: string): Promise<{ code: 0 | 1 | 2; report: string }> {
  const cloneDir = await mkdtemp(join(tmpdir(), 'guren-agent-catalog-published-'))
  try {
    // NO_HOOKS: a post-checkout hook writing into the fresh clone would be
    // read back below as what the public repository publishes
    const clone = Bun.spawnSync(['git', ...NO_HOOKS, 'clone', '--quiet', '--depth', '1', remote, cloneDir])
    if (!clone.success) {
      return { code: 2, report: `could not clone ${remote}:\n${clone.stderr.toString().trim()}` }
    }
    const rendered = await renderCatalog()
    const drift: string[] = []
    for (const file of rendered) {
      const published = Bun.file(join(cloneDir, file.path))
      if (!(await published.exists())) {
        drift.push(`missing in published: ${file.path}`)
        continue
      }
      if ((await published.text()) !== file.content) {
        drift.push(`differs: ${file.path}`)
      }
    }
    // files the publish would delete
    const tracked = Bun.spawnSync(['git', 'ls-files'], { cwd: cloneDir }).stdout.toString().split('\n').filter(Boolean)
    const renderedPaths = new Set(rendered.map((f) => f.path))
    for (const path of tracked) {
      if (!renderedPaths.has(path)) drift.push(`extra in published: ${path}`)
    }
    if (drift.length === 0) {
      return { code: 0, report: `gurenjs/agent-skills matches this checkout's render (${rendered.length} files).` }
    }
    return {
      code: 1,
      report:
        `gurenjs/agent-skills has drifted from this checkout's render:\n${drift.map((d) => `  ${d}`).join('\n')}\n` +
        'Run `bun run publish:agent-catalog` after the release that carries these sources.',
    }
  } finally {
    await rm(cloneDir, { recursive: true, force: true })
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const outIdx = args.indexOf('--out')
  const baseIdx = args.indexOf('--base')
  const base = baseIdx >= 0 ? args[baseIdx + 1] : undefined
  if (args.includes('--check')) {
    process.exitCode = await check(base, args.includes('--require-validate'))
    return
  }
  if (args.includes('--diff-published')) {
    const remote = process.env.GUREN_AGENT_SKILLS_REMOTE || 'https://github.com/gurenjs/agent-skills.git'
    const result = await diffPublished(remote)
    ;(result.code === 0 ? console.log : console.error)(result.report)
    process.exitCode = result.code
    return
  }
  const outDir = outIdx >= 0 && args[outIdx + 1] ? args[outIdx + 1]! : undefined
  if (!outDir) {
    throw new Error('Usage: build-agent-catalog.ts --out <dir> | --check [--base <ref>] [--require-validate] | --diff-published')
  }
  await rm(outDir, { recursive: true, force: true })
  const files = await writeCatalog(outDir)
  console.log(`Rendered ${files.length} files into ${relative(process.cwd(), outDir) || '.'}`)
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
}
