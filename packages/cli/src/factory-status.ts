/**
 * `guren factory:status` (RFC 0040 §12, "Readiness"): per stage of the line (§2), whether the application has what
 * the line needs there, with the files or settings read and the command that fixes it. What the Dev Center's line
 * page renders. A stage it cannot judge is `unknown`, never `ready`. The review stage introspects the application,
 * as `change:policy --check` does, so the command runs the application's registration.
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import { join, posix, relative, resolve } from 'node:path'

import { loadAgentTemplates, installedHarnessComponents } from './agent-harness'
import { planComponents } from './agent-targets'
import { REVIEW_DOC_FILE, syncReviewDoc, type ReviewDocResult } from './change/review-doc'
import { readReviewPolicySource, REVIEW_POLICY_FILE } from './change/review-policy'
import { toPosixRelative } from './discovery'
import { defaultGh, ghRepository, type GhResult, type GhRunner } from './github-cli'
import { discoverPlanFiles } from './plan-check'
import { runCaptured } from './subprocess'

export type FactoryStage = 'intake' | 'plan' | 'implement' | 'verify' | 'review' | 'merge' | 'release' | 'operate' | 'maintain' | 'learn'
export type FactoryReadiness = 'ready' | 'partial' | 'missing' | 'unknown'

export interface FactoryStageStatus {
  stage: FactoryStage
  status: FactoryReadiness
  /** The files or settings read, relative to the application. */
  read: string[]
  /** What was found, in a sentence. */
  detail: string
  /** The command that moves the stage on; absent where it is ready or nothing in this version can. */
  fix?: string
}

export const FACTORY_STATUS_REPORT_VERSION = 1

export interface FactoryStatusReport {
  reportVersion: typeof FACTORY_STATUS_REPORT_VERSION
  stages: FactoryStageStatus[]
}

export type { GhResult }

export interface FactoryStatusOptions {
  /** Read the repository's rules through `gh` for the merge stage. */
  remote?: boolean
  /** Defaults to `change:policy --check`. */
  reviewDoc?: (cwd: string) => Promise<ReviewDocResult>
  /** `gh` with these arguments. Defaults to the `gh` on PATH. */
  gh?: GhRunner
  /** The repository's top-level directory, where GitHub reads `.github/` from. Defaults to `git rev-parse --show-toplevel`. */
  repositoryRoot?: string
}

const ISSUE_TEMPLATES = ['feature', 'defect'] as const
// GitHub reads a Markdown template and an issue form alike.
const TEMPLATE_EXTENSIONS = ['.md', '.yml', '.yaml']
const EVIDENCE_COMMAND = /\bguren\s+change:evidence\b/u
const BARE_GATE = /\bguren\s+gate\b/u
const SWEEP_COMMAND = /\bguren\s+sweep\b/u
const RELEASE_COMMAND = /\bguren\s+release:record\b/u
// The Deploy step `guren add review` writes, until the application's own command replaces it.
const DEPLOY_PLACEHOLDER = /replace this step with the application's deploy command/u

interface Layout {
  cwd: string
  root: string
  nested: boolean
  /** A path under the repository root, as the report names it. */
  show: (path: string) => string
}

async function regularFile(path: string): Promise<boolean> {
  return stat(path).then((info) => info.isFile() && info.size > 0, () => false)
}

async function intake(layout: Layout): Promise<FactoryStageStatus> {
  const dir = join(layout.root, '.github/ISSUE_TEMPLATE')
  const found: string[] = []
  for (const name of ISSUE_TEMPLATES) {
    for (const extension of TEMPLATE_EXTENSIONS) {
      if (await regularFile(join(dir, `${name}${extension}`))) {
        found.push(layout.show(join(dir, `${name}${extension}`)))
        break
      }
    }
  }
  const status: FactoryReadiness = found.length === ISSUE_TEMPLATES.length ? 'ready' : found.length > 0 ? 'partial' : 'missing'
  return {
    stage: 'intake',
    status,
    read: [`${layout.show(dir)}/{feature,defect}.{md,yml,yaml}`],
    detail: status === 'ready' ? 'the feature and defect issue templates exist' : status === 'partial' ? `only ${found.join(', ')} exists` : 'no feature or defect issue template',
    ...(status === 'ready' ? {} : { fix: layout.nested ? `add the feature and defect templates under ${layout.show(dir)}` : 'bunx guren add review' }),
  }
}

async function plan(cwd: string): Promise<FactoryStageStatus> {
  const discovery = await discoverPlanFiles(cwd)
  const read = ['docs/plans/', '*.plan.json']
  if (discovery.files.length > 0) return { stage: 'plan', status: 'ready', read, detail: `${discovery.files.length} plan file${discovery.files.length === 1 ? '' : 's'} found` }
  if (discovery.unreadable.length > 0) return { stage: 'plan', status: 'unknown', read, detail: `${discovery.unreadable.map((entry) => toPosixRelative(cwd, entry.dir)).join(', ')} could not be listed` }
  return { stage: 'plan', status: 'missing', read, detail: 'no plan has been written here', fix: 'bunx guren plan "<request>" --print-prompt' }
}

async function implement(cwd: string): Promise<FactoryStageStatus> {
  const components = await installedHarnessComponents(cwd).catch(() => [])
  if (components.length === 0) return { stage: 'implement', status: 'missing', read: ['the agent harness'], detail: 'no agent harness is installed', fix: 'bunx guren agent:init' }
  // Each installed target reads its own copy of the skill: `.claude/` for Claude Code, `.agents/` for the rest.
  const skills = planComponents(components, await loadAgentTemplates(), 'App').map((file) => file.path).filter((path) => path.endsWith('/skills/fix/SKILL.md'))
  const absent: string[] = []
  for (const path of skills) if (!(await regularFile(join(cwd, path)))) absent.push(path)
  const read = ['the agent harness', ...skills]
  if (skills.length > 0 && absent.length === 0) return { stage: 'implement', status: 'ready', read, detail: `the harness (${components.join(', ')}) and its fix skill are installed` }
  return { stage: 'implement', status: 'partial', read, detail: `the harness (${components.join(', ')}) is installed without ${absent.length > 0 ? absent.join(', ') : 'the fix skill'}`, fix: 'bunx guren agent:sync' }
}

const disabled = (condition: unknown): boolean => condition === false || /^(?:\$\{\{\s*false\s*\}\}|false)$/u.test(String(condition ?? '').trim())

/** A `working-directory` written in place; one an expression computes is `null`, since no line under it can be attributed. */
function workingDirectory(value: unknown): string | null | undefined {
  if (value === undefined) return undefined
  return typeof value === 'string' && !value.includes('${{') ? value : null
}

const defaultDirectory = (holder: unknown): string | null | undefined => workingDirectory((holder as { defaults?: { run?: { 'working-directory'?: unknown } } } | null)?.defaults?.run?.['working-directory'])

interface WorkflowScript {
  run: string
  /** Where it runs, from the repository root (GitHub's own default); `null` when an expression decides. */
  dir: string | null
}

/** The `run:` scripts of a workflow's enabled steps, their comment lines dropped; `undefined` when it does not parse as one. */
function workflowScripts(text: string): WorkflowScript[] | undefined {
  let parsed: unknown
  try {
    parsed = Bun.YAML.parse(text)
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined
  const workflow = parsed as Record<string, unknown>
  // A YAML 1.1 reader takes the bare key `on` for `true`.
  if (!('on' in workflow) && !('true' in workflow)) return undefined
  const jobs = workflow.jobs
  if (typeof jobs !== 'object' || jobs === null) return undefined
  const scripts: WorkflowScript[] = []
  const workflowDir = defaultDirectory(workflow)
  for (const job of Object.values(jobs as Record<string, unknown>)) {
    if (typeof job !== 'object' || job === null || disabled((job as { if?: unknown }).if)) continue
    const jobDir = defaultDirectory(job)
    const steps = (job as { steps?: unknown }).steps
    if (!Array.isArray(steps)) continue
    for (const step of steps) {
      if (typeof step !== 'object' || step === null || disabled((step as { if?: unknown }).if)) continue
      const run = (step as { run?: unknown }).run
      const stepDir = workingDirectory((step as { 'working-directory'?: unknown })['working-directory'])
      const dir = stepDir !== undefined ? stepDir : jobDir !== undefined ? jobDir : workflowDir !== undefined ? workflowDir : '.'
      if (typeof run === 'string') scripts.push({ run: run.split('\n').filter((line) => !line.trim().startsWith('#')).join('\n'), dir })
    }
  }
  return scripts
}

interface Workflows {
  dir: string
  names: string[]
  /** Each workflow that parsed, with its enabled steps' scripts, in name order. */
  parsed: Array<{ shown: string; scripts: WorkflowScript[] }>
  unparsed: string[]
}

async function readWorkflows(layout: Layout): Promise<Workflows> {
  const dir = join(layout.root, '.github/workflows')
  const names = (await readdir(dir).catch(() => [] as string[])).filter((name) => name.endsWith('.yml') || name.endsWith('.yaml')).sort()
  const parsed: Workflows['parsed'] = []
  const unparsed: string[] = []
  for (const name of names) {
    const scripts = workflowScripts(await readFile(join(dir, name), 'utf8').catch(() => ''))
    const shown = layout.show(join(dir, name))
    if (scripts === undefined) unparsed.push(shown)
    else parsed.push({ shown, scripts })
  }
  return { dir, names, parsed, unparsed }
}

async function verify(layout: Layout, workflows: Workflows): Promise<FactoryStageStatus> {
  const { dir, names, unparsed } = workflows
  const read = [`${layout.show(dir)}/`]
  let gate: string | undefined
  for (const { shown, scripts } of workflows.parsed) {
    if (scripts.some((script) => EVIDENCE_COMMAND.test(script.run))) return { stage: 'verify', status: 'ready', read, detail: `${shown} runs change:evidence` }
    if (gate === undefined && scripts.some((script) => BARE_GATE.test(script.run))) gate = shown
  }
  const fix = layout.nested
    ? `add a workflow under ${layout.show(dir)} running bunx guren change:evidence --app ${toPosixRelative(layout.root, layout.cwd)}`
    : names.includes('change.yml') ? 'bunx guren add review --force' : 'bunx guren add review'
  const unread = unparsed.length > 0 ? `; ${unparsed.join(', ')} did not read as a workflow` : ''
  if (gate) return { stage: 'verify', status: 'partial', read, detail: `${gate} runs the bare gate, which gathers no evidence${unread}`, fix }
  return { stage: 'verify', status: unparsed.length > 0 ? 'unknown' : 'missing', read, detail: `no enabled workflow step runs change:evidence or the gate${unread}`, fix }
}

const ECHO = /^\s*(?:echo|printf)\b/u
const withoutInlineComment = (line: string): string => line.replace(/\s#.*$/u, '')

/**
 * The application a command line reads, from the repository root: the step's working directory, then a `cd` on the
 * line, then its `--app`; `undefined` where an expression decides the directory.
 */
function commandTarget(line: string, workingDir: string | null): string | undefined {
  if (workingDir === null) return undefined
  const dir = /(?:^|[;&|]\s*)cd\s+(?:"([^"]+)"|'([^']+)'|(\S+))/u.exec(line)
  const app = /\s--app(?:\s+|=)(?:"([^"]+)"|'([^']+)'|(\S+))/u.exec(line)
  const base = posix.join(workingDir, dir ? (dir[1] ?? dir[2] ?? dir[3])! : '.')
  return posix.normalize(app ? posix.join(base, (app[1] ?? app[2] ?? app[3])!) : base).replace(/^\.$/u, '').replace(/\/$/u, '')
}

/** Each command line of the workflow's scripts that runs `command` for `app`, its comment dropped, never one an `echo` prints. */
function commandLines(scripts: WorkflowScript[], command: RegExp, app: string): string[] {
  return scripts.flatMap((script) => script.run.split('\n').map(withoutInlineComment).filter((line) => command.test(line) && !ECHO.test(line) && commandTarget(line, script.dir) === app))
}

/** Ready once a workflow files this application's sweep issues and its monthly numbers; a sweep that only reads files nothing for intake. */
function maintain(layout: Layout, workflows: Workflows): FactoryStageStatus {
  const read = [`${layout.show(workflows.dir)}/`]
  let reads: string | undefined
  let filesOnly: string | undefined
  const app = layout.nested ? toPosixRelative(layout.root, layout.cwd) : ''
  for (const { shown, scripts } of workflows.parsed) {
    const sweeps = commandLines(scripts, SWEEP_COMMAND, app)
    // The flags are read from the sweep's own command, not from what else the line runs after `&&` or `;`.
    const own = sweeps.map((line) => line.split(/&&|\|\||[;|]/u).find((part) => SWEEP_COMMAND.test(part)) ?? '')
    const files = own.filter((part) => /\s--file\b/u.test(part))
    if (files.some((part) => /\s--numbers\b/u.test(part))) return { stage: 'maintain', status: 'ready', read, detail: `${shown} files the sweep's issues and the monthly numbers` }
    if (filesOnly === undefined && files.length > 0) filesOnly = shown
    if (reads === undefined && sweeps.length > 0) reads = shown
  }
  const fix = layout.nested
    ? `add a scheduled workflow under ${layout.show(workflows.dir)} running bunx guren sweep --file --numbers --app ${toPosixRelative(layout.root, layout.cwd)}`
    : 'bunx guren add review'
  const unread = workflows.unparsed.length > 0 ? `; ${workflows.unparsed.join(', ')} did not read as a workflow` : ''
  if (filesOnly) return { stage: 'maintain', status: 'partial', read, detail: `${filesOnly} files the sweep's issues without --numbers, so no month's numbers are kept${unread}`, fix: `add --numbers to the sweep step of ${filesOnly}, with pull-requests: read and actions: read on its job and fetch-depth: 0 on its checkout` }
  if (reads) return { stage: 'maintain', status: 'partial', read, detail: `${reads} runs guren sweep without --file, so it files no issue${unread}`, fix }
  return { stage: 'maintain', status: workflows.unparsed.length > 0 ? 'unknown' : 'missing', read, detail: `no enabled workflow step runs guren sweep${unread}`, fix }
}

/** Ready once a workflow records this application's releases with a deploy command of its own (RFC 0040 §9). */
function release(layout: Layout, workflows: Workflows): FactoryStageStatus {
  const read = [`${layout.show(workflows.dir)}/`]
  const app = layout.nested ? toPosixRelative(layout.root, layout.cwd) : ''
  let placeholder: string | undefined
  for (const { shown, scripts } of workflows.parsed) {
    // The flags are read from the command itself, not from what else the line runs; the environment is required.
    const own = commandLines(scripts, RELEASE_COMMAND, app).map((line) => line.split(/&&|\|\||[;|]/u).find((part) => RELEASE_COMMAND.test(part)) ?? '')
    if (!own.some((part) => /\s--environment(?:\s|=)/u.test(part))) continue
    if (!scripts.some((script) => DEPLOY_PLACEHOLDER.test(script.run))) return { stage: 'release', status: 'ready', read, detail: `${shown} records each release` }
    placeholder ??= shown
  }
  const unread = workflows.unparsed.length > 0 ? `; ${workflows.unparsed.join(', ')} did not read as a workflow` : ''
  if (placeholder) return { stage: 'release', status: 'partial', read, detail: `${placeholder} records releases, but its Deploy step is still the template's placeholder${unread}`, fix: `replace the Deploy step of ${placeholder} with the application's deploy command` }
  const fix = layout.nested
    ? `add a deploy workflow under ${layout.show(workflows.dir)} running bunx guren release:record --app ${toPosixRelative(layout.root, layout.cwd)} after the deploy`
    : 'bunx guren add review'
  return { stage: 'release', status: workflows.unparsed.length > 0 ? 'unknown' : 'missing', read, detail: `no enabled workflow step runs guren release:record${unread}`, fix }
}

async function review(cwd: string, check: (cwd: string) => Promise<ReviewDocResult>): Promise<FactoryStageStatus> {
  const base = { stage: 'review' as const, read: [REVIEW_DOC_FILE] }
  if (!(await regularFile(join(cwd, REVIEW_DOC_FILE)))) return { ...base, status: 'missing', detail: `no ${REVIEW_DOC_FILE}`, fix: 'bunx guren change:policy' }
  let result: ReviewDocResult
  try {
    result = await check(cwd)
  } catch (error) {
    return { ...base, status: 'unknown', detail: `${REVIEW_DOC_FILE} could not be checked: ${(error as Error).message.split('\n')[0]}` }
  }
  if (result.state === 'unreadable') return { ...base, status: 'unknown', detail: `${REVIEW_DOC_FILE} could not be checked, since the application did not read: ${result.reasons.join('; ')}` }
  const read = [...new Set([REVIEW_DOC_FILE, ...result.files.map((file) => file.file)])]
  const refused = result.files.filter((file) => file.state === 'refused')
  if (refused.length > 0) {
    return { stage: 'review', read, status: 'partial', detail: refused.map((file) => `${file.file} refused: ${(file.problems ?? []).join('; ')}`).join('; '), fix: `repair ${refused.map((file) => file.file).join(', ')}, then bunx guren change:policy` }
  }
  // A check writes nothing: a file reads `unchanged` when current.
  const stale = result.files.filter((file) => file.state !== 'unchanged')
  if (stale.length > 0) return { stage: 'review', read, status: 'partial', detail: stale.map((file) => `${file.file} is ${file.state}`).join(', '), fix: 'bunx guren change:policy' }
  const gaps = result.gaps.length > 0 ? `, though the graph did not read these whole: ${result.gaps.join('; ')}` : ''
  return { stage: 'review', read, status: 'ready', detail: `the generated blocks are current${gaps}` }
}

type Protection = 'requires-pull-request' | 'other' | 'none' | 'unreadable'

async function merge(cwd: string, options: FactoryStatusOptions): Promise<FactoryStageStatus> {
  const policySource = await readFile(join(cwd, REVIEW_POLICY_FILE), 'utf8').catch(() => undefined)
  const policy = policySource === undefined ? `no ${REVIEW_POLICY_FILE}` : readReviewPolicySource(policySource).state === 'read' ? undefined : `${REVIEW_POLICY_FILE} does not read`
  const base = { stage: 'merge' as const, read: [REVIEW_POLICY_FILE, ...(options.remote ? ["the default branch's rules and protection on GitHub"] : [])] }
  if (!options.remote) return { ...base, status: 'unknown', detail: `the repository's rules are read with --remote${policy ? `; ${policy}` : ''}` }
  const gh = options.gh ?? defaultGh
  const repository = await ghRepository(gh, cwd)
  if (!repository) return { ...base, status: 'unknown', detail: 'gh could not name the repository and its default branch (no gh, no login, or no GitHub remote)' }
  const { host, name, defaultBranch: branch, apiPath: path } = repository
  const target = `${name}@${branch}`
  const rules = await gh(['api', '--hostname', host, '--paginate', `${path}/rules/branches/${encodeURIComponent(branch)}`, '--jq', '.[].type'], cwd)
  if (!rules.ok) return { ...base, status: 'unknown', detail: `gh could not read the rules of ${target}` }
  const types = [...new Set(rules.stdout.split('\n').map((type) => type.trim()).filter((type) => type.length > 0))]
  const legacy = await gh(['api', '--hostname', host, `${path}/branches/${encodeURIComponent(branch)}/protection`, '--jq', '.required_pull_request_reviews != null'], cwd)
  // Reading branch protection takes the Administration permission; an unprotected branch answers 404 "Branch not protected".
  const protection: Protection = legacy.ok ? (legacy.stdout.trim() === 'true' ? 'requires-pull-request' : 'other') : /not protected/iu.test(legacy.stderr) ? 'none' : 'unreadable'
  if (types.includes('pull_request') || protection === 'requires-pull-request') {
    // Bypass actors, and whether agents open pull requests under an owner's login (§8), are not read.
    const limits = 'bypass actors and the identity agents open pull requests under are not read'
    if (policy) return { ...base, status: 'partial', detail: `${branch} needs a pull request to change, but ${policy}; ${limits}`, fix: policySource === undefined ? 'bunx guren add review' : `fix ${REVIEW_POLICY_FILE}` }
    return { ...base, status: 'ready', detail: `${branch} needs a pull request to change; ${limits}` }
  }
  const fix = `add a ruleset on ${name} requiring a pull request to ${branch}`
  if (types.length > 0 || protection === 'other') return { ...base, status: 'partial', detail: `${branch} has ${types.length > 0 ? `rules (${types.join(', ')})` : 'branch protection'} but none requires a pull request`, fix }
  if (protection === 'unreadable') return { ...base, status: 'unknown', detail: `${branch} has no ruleset, and its branch protection could not be read (it needs the Administration permission)` }
  return { ...base, status: 'missing', detail: `${branch} has no ruleset or branch protection`, fix }
}

async function learn(cwd: string): Promise<FactoryStageStatus> {
  const lessons = (await readdir(join(cwd, 'docs/lessons')).catch(() => [] as string[])).filter((name) => name.endsWith('.md'))
  return {
    stage: 'learn',
    status: lessons.length > 0 ? 'ready' : 'missing',
    read: ['docs/lessons/'],
    detail: lessons.length > 0 ? `${lessons.length} lesson${lessons.length === 1 ? '' : 's'} kept under docs/lessons/` : 'no lesson has been kept under docs/lessons/',
    ...(lessons.length > 0 ? {} : { fix: 'bunx guren make:lesson "<rule>" --from <commit>' }),
  }
}

/** The checkout's top-level directory, or `cwd` outside a repository. */
export async function repositoryRoot(cwd: string): Promise<string> {
  const result = await runCaptured(['git', 'rev-parse', '--show-toplevel'], cwd, { timeoutMs: 10_000 }).catch(() => undefined)
  return result && result.exitCode === 0 ? result.stdout.trim() : cwd
}

/** Every stage in the order of the line. */
export async function factoryStatus(cwd: string, options: FactoryStatusOptions = {}): Promise<FactoryStatusReport> {
  const root = resolve(options.repositoryRoot ?? (await repositoryRoot(cwd)))
  const layout: Layout = { cwd, root, nested: relative(root, resolve(cwd)) !== '', show: (path) => toPosixRelative(cwd, path) }
  const workflows = await readWorkflows(layout)
  return {
    reportVersion: FACTORY_STATUS_REPORT_VERSION,
    stages: [
      await intake(layout),
      await plan(cwd),
      await implement(cwd),
      await verify(layout, workflows),
      await review(cwd, options.reviewDoc ?? ((dir) => syncReviewDoc(dir, { check: true }))),
      await merge(cwd, options),
      release(layout, workflows),
      { stage: 'operate', status: 'unknown', read: [], detail: 'escaped-defect records are not read by this version (RFC 0040 §9)' },
      maintain(layout, workflows),
      await learn(cwd),
    ],
  }
}

export function formatFactoryStatus(report: FactoryStatusReport): string {
  const width = Math.max(...report.stages.map((stage) => stage.stage.length))
  return report.stages
    .flatMap((stage) => [
      `${stage.stage.padEnd(width)}  ${stage.status.padEnd(7)}  ${stage.detail}${stage.fix ? ` (${stage.fix})` : ''}`,
      ...(stage.read.length > 0 ? [`${' '.repeat(width)}  read: ${stage.read.join(', ')}`] : []),
    ])
    .join('\n')
}
