import { parseDocFrontmatter } from './docs-frontmatter'
import { safePathSegments } from './utils'

/**
 * The one rule for which files each agent target owns and how the canonical harness content
 * renders into them (RFC 0008): the app-relative files a target selection produces, their content,
 * and whether `agent:sync` owns each; `agent-harness.ts` does the I/O and derives sync detection
 * from the same plans. Non-Claude agents read the `AGENTS.md` + `.agents/` family (cursor/copilot also
 * get native rules); stop hooks go only to agents whose hook output reaches the turn (claude, codex, cursor).
 */

export const AGENT_TARGETS = ['claude', 'codex', 'cursor', 'copilot', 'opencode'] as const

export type AgentTarget = (typeof AGENT_TARGETS)[number]

/** The independently installable pieces of the harness, in install order. */
const COMPONENT_ORDER = ['claude', 'agents', 'cursor', 'copilot', 'codex', 'opencode'] as const

export type HarnessComponent = (typeof COMPONENT_ORDER)[number]

/**
 * Components whose managed files identify them on disk, letting `agent:sync`
 * re-plan them. opencode is not here: its managed output is the shared `agents`
 * family, and its only distinct file is a user-owned MCP config sync must never
 * re-plan (it never widens a user's config). The test suite pins the converse:
 * a component outside this list plans no managed file.
 */
export const DETECTABLE_COMPONENTS = [
  'claude',
  'agents',
  'cursor',
  'copilot',
  'codex',
] as const satisfies readonly HarnessComponent[]

export type DetectableComponent = (typeof DETECTABLE_COMPONENTS)[number]

/**
 * The substring that marks an MCP client config as already carrying the
 * Guren endpoint. One spelling for every planned config; the endpoint URL
 * itself lives in the `targets/*` MCP templates.
 */
const MCP_ENDPOINT_MARKER = '_guren/mcp'

/** Same role for the hook configs: the script path every hooks config the harness writes points at. */
const STOP_HOOK_MARKER = 'hooks/gate-on-stop.ts'

// One command, so the two run in order: Claude Code runs the hooks of one event in parallel. The `grep` keeps
// the address line alone, so an older CLI's usage text for an unknown command never reaches the session.
const SESSION_START_COMMAND = "cd \"${CLAUDE_PROJECT_DIR}\" && { bunx guren context 2>/dev/null; bunx guren dev-center --ensure 2>/dev/null | grep '^Dev Center: '; } || true"

/**
 * Hook commands earlier harness versions wrote into the user-owned `.claude/settings.json`,
 * each with the command the template carries now: anchored to the project directory, since
 * Claude Code runs a hook in the session cwd, and the session start's with the Dev Center.
 * Matched against whole command values only, so a command the user wrote is never flagged.
 */
export const LEGACY_CLAUDE_HOOK_COMMANDS: ReadonlyArray<{ from: string; to: string }> = [
  {
    from: 'bunx guren context 2>/dev/null || true',
    to: SESSION_START_COMMAND,
  },
  {
    from: 'cd "${CLAUDE_PROJECT_DIR}" && bunx guren context 2>/dev/null || true',
    to: SESSION_START_COMMAND,
  },
  {
    from: 'bun .claude/hooks/check-after-edit.ts',
    to: 'bun "${CLAUDE_PROJECT_DIR}/.claude/hooks/check-after-edit.ts"',
  },
  {
    from: 'bun .claude/hooks/gate-on-stop.ts',
    to: 'bun "${CLAUDE_PROJECT_DIR}/.claude/hooks/gate-on-stop.ts"',
  },
]

/**
 * A claim over files the planner owns outright: a match the current plan does not write is
 * a leftover that `agent:sync` reports and `--prune` deletes. `files` claims named top-level
 * files, `pattern` framework-named files in a shared directory, `children` named subdirectories
 * of a root. No shape claims a whole root: skills roots also hold third-party skills (`npx skills
 * add`, Agent Plugins; flat, RFC 0011), rules roots the project's own, so claims name only the plan plus `RETIRED_CANONICAL_*`.
 */
export type ManagedNamespace =
  | { kind: 'files'; dir: string; names: readonly string[] }
  | { kind: 'pattern'; dir: string; prefix: string; suffix: string }
  | { kind: 'children'; dir: string; names: readonly string[] }

type PatternNamespace = Extract<ManagedNamespace, { kind: 'pattern' }>

/**
 * The one spelling of a family root's canonical directories. `planComponents`
 * builds every written path from it and `managedNamespaces` claims the same
 * value, so a renamed root cannot leave the claim pointing at the old
 * location (where prune would then eat the freshly written files).
 */
type CanonicalDirs = { rules: string; skills: string }

function canonicalDirs(root: '.claude' | '.agents'): CanonicalDirs {
  return { rules: `${root}/rules`, skills: `${root}/skills` }
}

/**
 * Canonical skill directory names the harness shipped in an earlier version and
 * does not plan now. Prune still owns these: a `children` claim over the current plan
 * alone cannot recognize a skill that left the set. Removing a skill from `core/skills/`
 * means adding its old name here — a review obligation, untestable since the repository
 * has no record of past shipments; the test only pins that a retired name never returns.
 */
export const RETIRED_CANONICAL_SKILLS: readonly string[] = []

/**
 * Canonical rule filenames the harness shipped in an earlier version and does not
 * plan now, under the same discipline as `RETIRED_CANONICAL_SKILLS`: a `files` claim
 * over the current plan cannot recognize a rule that left the set, so removing or renaming
 * a file in `core/rules/` means adding its old filename here (a review obligation). Names
 * include the extension (`orm-models.md`); the native `guren-*` re-renderings are claimed by pattern.
 */
export const RETIRED_CANONICAL_RULES: readonly string[] = []

/**
 * The native-rule namespaces double as the path rule `planComponents` writes
 * with, so the prune pattern and the written names cannot drift apart.
 */
const CURSOR_RULES_NAMESPACE: PatternNamespace = {
  kind: 'pattern',
  dir: '.cursor/rules',
  prefix: 'guren-',
  suffix: '.mdc',
}

const COPILOT_RULES_NAMESPACE: PatternNamespace = {
  kind: 'pattern',
  dir: '.github/instructions',
  prefix: 'guren-',
  suffix: '.instructions.md',
}

function nativeRulePath(namespace: PatternNamespace, stem: string): string {
  return `${namespace.dir}/${namespace.prefix}${stem}${namespace.suffix}`
}

/**
 * A claimed name must be exactly one plain path segment: the claim is interpolated
 * into a directory the prune walker will `rm` under, so `..` would claim outside the
 * app. Traversal is `safePathSegments`' rule (it rejects `.`, `..`, backslash, NUL);
 * this adds only "exactly one segment", so a legal nested `a/b` is still refused. Checked
 * here because `claimFamily` is the sole producer of `children` claims; a second guard at the walk could never fire in a test.
 */
function assertClaimName(name: string, label: 'rule' | 'skill'): void {
  if (safePathSegments(name, `${label} claim`).length !== 1) {
    throw new Error(`Agent harness ${label} claim "${name}" is not a single path segment`)
  }
}

/**
 * The skill directory names a `children` claim over `skillsDir` covers: every
 * immediate child the plan writes into, plus the retired names. Derived from
 * the plan rather than listed, so a renamed or added canonical skill cannot
 * leave the claim behind.
 */
function claimedSkillNames(
  skillsDir: string,
  plan: readonly PlannedFile[],
  retired: readonly string[],
): string[] {
  for (const name of retired) {
    assertClaimName(name, 'skill')
  }
  const names = new Set<string>(retired)
  const prefix = `${skillsDir}/`
  for (const file of plan) {
    if (!file.managed || !file.path.startsWith(prefix)) {
      continue
    }
    const child = file.path.slice(prefix.length).split('/')[0]
    if (child) {
      assertClaimName(child, 'skill')
      names.add(child)
    }
  }
  return [...names].sort()
}

/**
 * The names a prune claim owns beyond what the current plan writes: what the
 * harness shipped under an earlier release. Defaults to the tombstone
 * constants; passed explicitly only by tests, which is the only way to
 * exercise a path whose constants are empty today.
 */
export interface RetiredNames {
  rules?: readonly string[]
  skills?: readonly string[]
}

/**
 * The rule filenames a `files` claim over `rulesDir` covers: every file the plan
 * writes directly into it, plus the retired names. Derived from the plan rather than
 * listed, so a renamed or added canonical rule cannot leave the claim behind. Planned
 * names are in the claim even though the prune walk excludes planned paths: they reach
 * a leftover differing by case alone, which `findStaleManagedFiles` settles by file identity.
 */
function claimedRuleNames(
  rulesDir: string,
  plan: readonly PlannedFile[],
  retired: readonly string[],
): string[] {
  for (const name of retired) {
    assertClaimName(name, 'rule')
  }
  const names = new Set<string>(retired)
  const prefix = `${rulesDir}/`
  for (const file of plan) {
    if (!file.managed || !file.path.startsWith(prefix)) {
      continue
    }
    // nested rules are refused when the plan is built; this is the claim's
    // own guard on the same invariant, and on a retired name beside it
    const name = file.path.slice(prefix.length)
    assertClaimName(name, 'rule')
    names.add(name)
  }
  return [...names].sort()
}

/**
 * The namespaces the given components own. Deliberately narrower than the managed
 * file set: `.claude/agents/` and the hooks directories (`.claude/`, `.codex/`, `.cursor/`)
 * ship managed files too, but those are the conventional home for user-authored subagents
 * and hooks, and a name pattern cannot tell the two apart, so stale copies are left to the user.
 * The rules and skills roots are shared with the project too, hence claimed by name only.
 */
export function managedNamespaces(
  components: Iterable<HarnessComponent>,
  plan: readonly PlannedFile[],
  retired: RetiredNames = {},
): ManagedNamespace[] {
  const retiredRules = retired.rules ?? RETIRED_CANONICAL_RULES
  const retiredSkills = retired.skills ?? RETIRED_CANONICAL_SKILLS
  const active = new Set<HarnessComponent>(components)
  const namespaces: ManagedNamespace[] = []
  const claimFamily = (root: '.claude' | '.agents'): void => {
    const dirs = canonicalDirs(root)
    namespaces.push(
      { kind: 'files', dir: dirs.rules, names: claimedRuleNames(dirs.rules, plan, retiredRules) },
      {
        kind: 'children',
        dir: dirs.skills,
        names: claimedSkillNames(dirs.skills, plan, retiredSkills),
      },
    )
  }
  if (active.has('claude')) {
    claimFamily('.claude')
  }
  if (active.has('agents')) {
    claimFamily('.agents')
  }
  if (active.has('cursor')) {
    namespaces.push(CURSOR_RULES_NAMESPACE)
  }
  if (active.has('copilot')) {
    namespaces.push(COPILOT_RULES_NAMESPACE)
  }
  return namespaces
}

export interface PlannedFile {
  /** App-relative POSIX path, e.g. `.agents/rules/testing.md`. */
  path: string
  /** Fully rendered content — no template tokens survive planning. */
  content: string
  /** true → `agent:sync` overwrites; false → written once, only `init --force` replaces. */
  managed: boolean
  /**
   * Set on MCP client configs: when the file already exists without this
   * marker, `agent:init` reports the content as a snippet to merge by hand
   * instead of touching a config that may carry unrelated settings.
   */
  merge?: {
    marker: string
    /** What the snippet adds, for the merge-by-hand message. */
    hint: string
    /** Hook commands an earlier template wrote here, reported with their replacement while the file keeps them. */
    supersedes?: ReadonlyArray<{ from: string; to: string }>
  }
}

/** Template-relative POSIX path → raw content. */
export type TemplateFiles = Map<string, string>

/**
 * Template directories copied wholesale into a planned tree (consumed by iteration,
 * not by name). Everything else must be `get()`-consumed by `planComponents`; the
 * completeness test in `tests/agent-targets.test.ts` records the planner's actual
 * reads over the real templates and fails on any file reachable by neither route,
 * so a new template cannot be silently left uninstalled.
 */
export const BULK_TEMPLATE_PREFIXES = [
  'core/rules/',
  'core/skills/',
  'core/hooks/',
  'targets/claude/agents/',
  'targets/claude/hooks/',
  'targets/cursor/hooks/',
  'targets/agents/skills/',
] as const

/**
 * Parse a `--target` value: comma-separated target names, or `all`.
 * Every entry is validated before `all` expands, so a typo never silently
 * installs anything.
 */
export function parseTargetList(raw: string): AgentTarget[] {
  const parts = raw
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)

  const targets: AgentTarget[] = []
  let all = false
  for (const part of parts) {
    if (part === 'all') {
      all = true
      continue
    }
    if (!(AGENT_TARGETS as readonly string[]).includes(part)) {
      throw new Error(
        `Unknown agent target "${part}". Valid targets: ${AGENT_TARGETS.join(', ')}, all.`,
      )
    }
    if (!targets.includes(part as AgentTarget)) {
      targets.push(part as AgentTarget)
    }
  }
  if (all) {
    return [...AGENT_TARGETS]
  }
  if (targets.length === 0) {
    throw new Error(`No agent targets given. Valid targets: ${AGENT_TARGETS.join(', ')}, all.`)
  }
  return targets
}

/**
 * Order components and restore the install invariant: every non-Claude tool
 * implies the shared agents family. `agent:sync` funnels detected components
 * through this too, so a cursor/copilot install whose `.agents/` tree was
 * deleted gets it recreated instead of refreshing native rules that
 * reference a missing directory.
 */
export function normalizeComponents(components: Iterable<HarnessComponent>): HarnessComponent[] {
  const active = new Set<HarnessComponent>(components)
  if ([...active].some((component) => component !== 'claude' && component !== 'agents')) {
    active.add('agents')
  }
  return COMPONENT_ORDER.filter((component) => active.has(component))
}

export function componentsForTargets(targets: AgentTarget[]): HarnessComponent[] {
  // every target name is also its component name
  return normalizeComponents(targets)
}

const RULES_DIR_TOKEN = '__RULES_DIR__'
const SKILLS_DIR_TOKEN = '__SKILLS_DIR__'
const APP_TITLE_TOKEN = '__APP_TITLE__'
// The review contract (RFC 0040 §7): one body the Claude agent and the `.agents` skill both carry.
const REVIEW_CONTRACT_TOKEN = '__REVIEW_CONTRACT__'
const TOKEN_RE = /__[A-Z][A-Z_]*__/u

export interface RuleDoc {
  /** The heading on the body's first non-blank line: the only description Cursor and Copilot are given. */
  description: string
  paths: string[]
  /** Everything after the closing `---`. */
  body: string
}

/**
 * Read a canonical rule file: `paths` is its only frontmatter key, since Claude Code
 * reads nothing else from a rule and loads one without `paths` into every session.
 * Validation is strict on purpose: a rule this cannot read must fail the install
 * (and the test suite) loudly, not ship to Cursor/Copilot with an empty scope.
 */
function parseRuleDoc(name: string, content: string): RuleDoc {
  const parsed = parseDocFrontmatter(content)
  const paths = Array.isArray(parsed?.data.paths)
    ? parsed.data.paths.filter((path): path is string => typeof path === 'string')
    : []
  // Only the first line: a `# ` comment in a code fence must never become the description.
  const firstLine = parsed?.body.trimStart().split('\n')[0] ?? ''
  const description = /^# +(.+?)\s*$/u.exec(firstLine)?.[1] ?? ''
  if (!parsed || !description || paths.length === 0) {
    throw new Error(
      `Agent harness rule ${name} needs a \`# \` heading as its first line and at least one \`paths\` pattern`,
    )
  }
  return { description, paths, body: parsed.body }
}

/**
 * A YAML double-quoted scalar. A plain one breaks on a leading `*` (every `**` pattern),
 * `@` or `&`, and on `: ` or ` #` anywhere; Cursor's own rule writer quotes `globs` the same way.
 */
function yamlString(value: string): string {
  return JSON.stringify(value)
}

/** Cursor rule: `.mdc` frontmatter, where the scope key is `globs` (a comma-joined string). */
function renderCursorRule(doc: RuleDoc): string {
  return `---\ndescription: ${yamlString(doc.description)}\nglobs: ${yamlString(doc.paths.join(','))}\nalwaysApply: false\n---\n${doc.body}`
}

/** Copilot instructions: `applyTo` carries the comma-joined patterns. */
function renderCopilotRule(doc: RuleDoc): string {
  return `---\ndescription: ${yamlString(doc.description)}\napplyTo: ${yamlString(doc.paths.join(','))}\n---\n${doc.body}`
}

/**
 * `app/{Http,Jobs}/**` as `app/Http/**` and `app/Jobs/**`: Cursor's `globs` and Copilot's `applyTo`
 * are comma-joined, so a brace's comma would split the glob. A group with no comma is literal, as
 * minimatch reads it, and is set aside first so the groups around it still expand.
 */
export function expandBraces(glob: string): string[] {
  const literals: string[] = []
  const masked = glob.replace(/\{[^{},]*\}/gu, (group) => `\u0000${literals.push(group) - 1}\u0000`)
  const expand = (value: string): string[] => {
    const match = /\{([^{}]*)\}/u.exec(value)
    if (!match) return [value]
    return match[1]!.split(',').flatMap((part) => expand(`${value.slice(0, match.index)}${part}${value.slice(match.index + match[0].length)}`))
  }
  return expand(masked).map((value) => value.replace(/\u0000(\d+)\u0000/gu, (_, index: string) => literals[Number(index)]!))
}

/**
 * A path-scoped rule written outside the harness's templates (`change:policy`'s lessons file), at
 * one name in each component's rule directory. The name carries no `guren-` prefix, so the native
 * namespaces' prune pattern never claims it, and the canonical roots claim only the names they plan.
 */
export function renderScopedRule(component: HarnessComponent, name: string, doc: RuleDoc): { path: string; content: string } | undefined {
  const canonical = (root: '.claude' | '.agents') => ({ path: `${canonicalDirs(root).rules}/${name}.md`, content: `---\npaths:\n${doc.paths.map((path) => `  - ${yamlString(path)}`).join('\n')}\n---\n${doc.body}` })
  switch (component) {
    case 'claude': return canonical('.claude')
    case 'agents': return canonical('.agents')
    case 'cursor': return { path: `${CURSOR_RULES_NAMESPACE.dir}/${name}${CURSOR_RULES_NAMESPACE.suffix}`, content: renderCursorRule({ ...doc, paths: [...new Set(doc.paths.flatMap(expandBraces))] }) }
    case 'copilot': return { path: `${COPILOT_RULES_NAMESPACE.dir}/${name}${COPILOT_RULES_NAMESPACE.suffix}`, content: renderCopilotRule({ ...doc, paths: [...new Set(doc.paths.flatMap(expandBraces))] }) }
    default: return undefined
  }
}

export function planComponents(
  components: HarnessComponent[],
  templates: TemplateFiles,
  appTitle: string,
): PlannedFile[] {
  const planned = new Map<string, PlannedFile>()
  const add = (file: PlannedFile): void => {
    const leftover = TOKEN_RE.exec(file.content)
    if (leftover) {
      throw new Error(`Agent harness left ${leftover[0]} unrendered in ${file.path}`)
    }
    const existing = planned.get(file.path)
    if (existing) {
      if (existing.content !== file.content) {
        throw new Error(`Agent harness planned conflicting content for ${file.path}`)
      }
      return
    }
    planned.set(file.path, file)
  }
  const get = (templatePath: string): string => {
    const content = templates.get(templatePath)
    if (content === undefined) {
      throw new Error(`Agent harness template is missing ${templatePath}`)
    }
    return content
  }
  const under = (prefix: string): Array<[rel: string, content: string]> =>
    [...templates]
      .filter(([path]) => path.startsWith(prefix))
      .map(([path, content]) => [path.slice(prefix.length), content])

  const render = (content: string, dirs?: CanonicalDirs): string => {
    const withContract = content.includes(REVIEW_CONTRACT_TOKEN)
      ? content.replaceAll(REVIEW_CONTRACT_TOKEN, get('core/review-contract.md').trimEnd())
      : content
    const withTitle = withContract.replaceAll(APP_TITLE_TOKEN, appTitle)
    return dirs === undefined
      ? withTitle
      : withTitle.replaceAll(RULES_DIR_TOKEN, dirs.rules).replaceAll(SKILLS_DIR_TOKEN, dirs.skills)
  }

  /**
   * Entry document: shared intro + per-target workflow + shared rule catalog
   * + shared body. The workflow fragment owns its own headings (or continues
   * the intro's last section) and ends with its target's lead-in to the
   * catalog; catalog and body stay target-neutral apart from __RULES_DIR__ / __SKILLS_DIR__.
   */
  const entryDoc = (workflowPath: string, dirs: CanonicalDirs): string =>
    render(
      `${get('core/entry-intro.md')}\n${get(workflowPath)}\n${get('core/rules-catalog.md')}\n${get('core/entry-body.md')}`,
      dirs,
    )

  /** A user-owned config the harness only seeds: merge-hinted when it already exists without `marker`. */
  const addUserConfig = (
    path: string,
    templatePath: string,
    marker: string,
    hint: string,
    supersedes?: ReadonlyArray<{ from: string; to: string }>,
  ): void => {
    const content = get(templatePath)
    // A seed without its own marker would turn every merge hint for it into a no-op.
    if (!content.includes(marker)) {
      throw new Error(`Agent harness template ${templatePath} does not contain its merge marker "${marker}"`)
    }
    add({ path, content, managed: false, merge: { marker, hint, supersedes } })
  }
  const addMcpConfig = (path: string, templatePath: string): void =>
    addUserConfig(path, templatePath, MCP_ENDPOINT_MARKER, 'the Guren MCP server')
  const addStopHookConfig = (path: string, templatePath: string): void =>
    addUserConfig(path, templatePath, STOP_HOOK_MARKER, 'the `guren gate` stop hook')
  /** A template subtree copied as managed files under `dir`. */
  const addTree = (prefix: string, dir: string, dirs?: CanonicalDirs): void => {
    for (const [rel, content] of under(prefix)) {
      add({ path: `${dir}/${rel}`, content: render(content, dirs), managed: true })
    }
  }

  /** The canonical rules + skills trees, rendered for one root directory. */
  const addCanonical = (root: '.claude' | '.agents'): void => {
    const dirs = canonicalDirs(root)
    for (const [rel, content] of under('core/rules/')) {
      // A rule has to be a flat file, and nothing else in the planner says so:
      // the native projections fold the path into one filename (`guren-http/auth.mdc`),
      // and both the pattern claim and the canonical roots' `files` claim scan a
      // directory's top level only. A nested rule would install fine and then be
      // unreachable by every claim that cleans it up — so it fails here, on the release that adds it.
      if (rel.includes('/')) {
        throw new Error(
          `Agent harness rule ${rel} must be a flat file — a nested rule cannot be claimed for pruning`,
        )
      }
      add({ path: `${dirs.rules}/${rel}`, content: render(content, dirs), managed: true })
    }
    for (const [rel, content] of under('core/skills/')) {
      add({ path: `${dirs.skills}/${rel}`, content: render(content, dirs), managed: true })
    }
  }

  if (components.includes('claude')) {
    // Claude Code does not read AGENTS.md, so it always gets the full
    // CLAUDE.md — even next to an AGENTS.md for other agents. Same intro and
    // body; only the workflow section differs (hooks vs. manual loop).
    add({
      path: 'CLAUDE.md',
      content: entryDoc('targets/claude/workflow.md', canonicalDirs('.claude')),
      managed: false,
    })
    addMcpConfig('.mcp.json', 'targets/claude/mcp.json')
    addUserConfig(
      '.claude/settings.json',
      'targets/claude/settings.json',
      STOP_HOOK_MARKER,
      'the Guren hooks (the edit check and the `guren gate` stop hook)',
      LEGACY_CLAUDE_HOOK_COMMANDS,
    )
    addTree('targets/claude/agents/', '.claude/agents', canonicalDirs('.claude'))
    addTree('targets/claude/hooks/', '.claude/hooks')
    // The Claude Code / Codex stop hook: one script, one stdin/exit-code contract.
    addTree('core/hooks/', '.claude/hooks')
    addCanonical('.claude')
  }

  if (components.includes('agents')) {
    add({
      path: 'AGENTS.md',
      content: entryDoc('targets/agents/workflow.md', canonicalDirs('.agents')),
      managed: false,
    })
    addCanonical('.agents')
    // Claude Code reads the contract through its `code-review` agent; every other target through this skill.
    addTree('targets/agents/skills/', canonicalDirs('.agents').skills, canonicalDirs('.agents'))
  }

  // Cursor and Copilot load path-scoped rules natively; re-render the
  // canonical rules into their formats. Generated files in these shared
  // directories carry a `guren-` prefix so framework ownership stays
  // unambiguous next to user-authored rules.
  const nativeRuleDocs: Array<[stem: string, doc: RuleDoc]> =
    components.includes('cursor') || components.includes('copilot')
      ? under('core/rules/').map(([rel, content]) => [
          rel.replace(/\.md$/u, ''),
          // The references a rule points to ship under `.agents/skills/`, which every non-Claude target installs.
          parseRuleDoc(rel, render(content, canonicalDirs('.agents'))),
        ])
      : []

  if (components.includes('cursor')) {
    for (const [stem, doc] of nativeRuleDocs) {
      add({
        path: nativeRulePath(CURSOR_RULES_NAMESPACE, stem),
        content: renderCursorRule(doc),
        managed: true,
      })
    }
    addMcpConfig('.cursor/mcp.json', 'targets/cursor/mcp.json')
    addTree('targets/cursor/hooks/', '.cursor/hooks')
    addStopHookConfig('.cursor/hooks.json', 'targets/cursor/hooks.json')
  }
  if (components.includes('copilot')) {
    for (const [stem, doc] of nativeRuleDocs) {
      add({
        path: nativeRulePath(COPILOT_RULES_NAMESPACE, stem),
        content: renderCopilotRule(doc),
        managed: true,
      })
    }
    addMcpConfig('.vscode/mcp.json', 'targets/copilot/mcp.json')
  }

  if (components.includes('codex')) {
    addMcpConfig('.codex/config.toml', 'targets/codex/config.toml')
    // Codex's analogue of the .claude/settings.json permission allowlist:
    // Starlark approval rules for shell commands, not instruction rules.
    // User-owned like settings.json — sync never widens a policy file.
    add({
      path: '.codex/rules/guren.rules',
      content: get('targets/codex/rules/guren.rules'),
      managed: false,
    })
    addTree('core/hooks/', '.codex/hooks')
    addStopHookConfig('.codex/hooks.json', 'targets/codex/hooks.json')
  }
  if (components.includes('opencode')) {
    addMcpConfig('opencode.json', 'targets/opencode/opencode.json')
  }

  return [...planned.values()].sort((a, b) => a.path.localeCompare(b.path))
}
