/**
 * `guren factory:status` (RFC 0040 §12, "Readiness"): per stage of the line (§2), whether the application has what
 * the line needs there, with the file or setting read and the command that fixes it. Read-only, and what the Dev
 * Center's line page renders. A stage it cannot judge is `unknown`, never `ready`.
 */
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { runsBareGate } from './add-review'
import { installedHarnessComponents } from './agent-harness'
import { REVIEW_DOC_FILE, syncReviewDoc, type ReviewDocResult } from './change/review-doc'
import { REVIEW_POLICY_FILE } from './change/review-policy'
import { runCaptured } from './subprocess'

export type FactoryStage = 'intake' | 'plan' | 'implement' | 'verify' | 'review' | 'merge' | 'release' | 'learn'
export type FactoryReadiness = 'ready' | 'partial' | 'missing' | 'unknown'

export interface FactoryStageStatus {
  stage: FactoryStage
  status: FactoryReadiness
  /** The files or settings read, app-relative. */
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

export interface FactoryStatusOptions {
  /** Read the repository's rules through `gh` for the merge stage. */
  remote?: boolean
  /** Defaults to `change:policy --check`. */
  reviewDoc?: (cwd: string) => Promise<ReviewDocResult>
  /** `gh` with these arguments, its stdout or `undefined` when it failed. Defaults to the `gh` on PATH. */
  gh?: (args: readonly string[], cwd: string) => Promise<string | undefined>
}

const ISSUE_TEMPLATES = ['.github/ISSUE_TEMPLATE/feature.md', '.github/ISSUE_TEMPLATE/defect.md']
const CHANGE_WORKFLOW = '.github/workflows/change.yml'
const CI_WORKFLOWS = ['.github/workflows/ci.yml', '.github/workflows/ci.yaml']
// Claude Code installs skills under `.claude/`, every other target under `.agents/`.
const FIX_SKILLS = ['.claude/skills/fix/SKILL.md', '.agents/skills/fix/SKILL.md']

const read = (cwd: string, path: string): Promise<string | undefined> => readFile(join(cwd, path), 'utf8').catch(() => undefined)

function intake(cwd: string): FactoryStageStatus {
  const present = ISSUE_TEMPLATES.filter((path) => existsSync(join(cwd, path)))
  const status: FactoryReadiness = present.length === ISSUE_TEMPLATES.length ? 'ready' : present.length > 0 ? 'partial' : 'missing'
  return {
    stage: 'intake',
    status,
    read: ISSUE_TEMPLATES,
    detail: status === 'ready' ? 'the feature and defect issue templates exist' : status === 'partial' ? `only ${present.join(', ')} exists` : 'no feature or defect issue template',
    ...(status === 'ready' ? {} : { fix: 'bunx guren add review' }),
  }
}

function plan(cwd: string): FactoryStageStatus {
  const ready = existsSync(join(cwd, 'docs/plans'))
  return {
    stage: 'plan',
    status: ready ? 'ready' : 'missing',
    read: ['docs/plans/'],
    detail: ready ? 'docs/plans/ holds the plans' : 'no docs/plans/ directory, so no plan has been written here',
    ...(ready ? {} : { fix: 'bunx guren plan "<request>" --print-prompt' }),
  }
}

async function implement(cwd: string): Promise<FactoryStageStatus> {
  const components = await installedHarnessComponents(cwd).catch(() => [])
  const fix = FIX_SKILLS.some((path) => existsSync(join(cwd, path)))
  const status: FactoryReadiness = components.length === 0 ? 'missing' : fix ? 'ready' : 'partial'
  return {
    stage: 'implement',
    status,
    read: ['the agent harness', ...FIX_SKILLS],
    detail: status === 'ready' ? `the harness (${components.join(', ')}) and its fix skill are installed` : status === 'partial' ? `the harness (${components.join(', ')}) is installed without the fix skill` : 'no agent harness is installed',
    ...(status === 'ready' ? {} : { fix: status === 'partial' ? 'bunx guren agent:sync' : 'bunx guren agent:init' }),
  }
}

async function verify(cwd: string): Promise<FactoryStageStatus> {
  const change = await read(cwd, CHANGE_WORKFLOW)
  if (change !== undefined && /\bguren\s+change:evidence\b/u.test(change)) {
    return { stage: 'verify', status: 'ready', read: [CHANGE_WORKFLOW], detail: `${CHANGE_WORKFLOW} runs change:evidence` }
  }
  const ci = (await Promise.all(CI_WORKFLOWS.map(async (path) => [path, await read(cwd, path)] as const))).find(([, text]) => text !== undefined && runsBareGate(text))
  return {
    stage: 'verify',
    status: ci ? 'partial' : 'missing',
    read: [CHANGE_WORKFLOW, ...CI_WORKFLOWS],
    detail: ci ? `${ci[0]} runs the bare gate, which gathers no evidence` : 'no workflow runs change:evidence or the gate',
    fix: 'bunx guren add review',
  }
}

async function review(cwd: string, check: (cwd: string) => Promise<ReviewDocResult>): Promise<FactoryStageStatus> {
  const base = { stage: 'review' as const, read: [REVIEW_DOC_FILE] }
  if (!existsSync(join(cwd, REVIEW_DOC_FILE))) return { ...base, status: 'missing', detail: `no ${REVIEW_DOC_FILE}`, fix: 'bunx guren change:policy' }
  let result: ReviewDocResult
  try {
    result = await check(cwd)
  } catch (error) {
    return { ...base, status: 'unknown', detail: `${REVIEW_DOC_FILE} could not be checked: ${(error as Error).message.split('\n')[0]}` }
  }
  if (result.state === 'unreadable') return { ...base, status: 'unknown', detail: `${REVIEW_DOC_FILE} could not be checked against the application, which did not read` }
  // A check writes nothing: a file reads `unchanged` when current.
  const stale = result.files.filter((file) => file.state !== 'unchanged')
  if (stale.length === 0) return { ...base, status: 'ready', detail: `${REVIEW_DOC_FILE} describes the application as it is` }
  return { ...base, status: 'partial', detail: `${stale.map((file) => `${file.file} is ${file.state}`).join(', ')}`, fix: 'bunx guren change:policy' }
}

async function merge(cwd: string, options: FactoryStatusOptions): Promise<FactoryStageStatus> {
  const policy = existsSync(join(cwd, REVIEW_POLICY_FILE))
  const base = { stage: 'merge' as const, read: [REVIEW_POLICY_FILE, ...(options.remote ? ['the default branch\'s rules on GitHub'] : [])] }
  if (!options.remote) return { ...base, status: 'unknown', detail: `the repository's rules are read with --remote${policy ? '' : `; no ${REVIEW_POLICY_FILE}`}` }
  const gh = options.gh ?? defaultGh
  const repository = await gh(['repo', 'view', '--json', 'nameWithOwner,defaultBranchRef', '--jq', '.nameWithOwner + " " + .defaultBranchRef.name'], cwd)
  const [name, branch] = (repository ?? '').trim().split(' ')
  if (!name || !branch) return { ...base, status: 'unknown', detail: 'gh could not name the repository and its default branch (no gh, no login, or no GitHub remote)' }
  const rules = await gh(['api', `repos/${name}/rules/branches/${branch}`, '--jq', '[.[].type] | join(" ")'], cwd)
  if (rules === undefined) return { ...base, status: 'unknown', detail: `gh could not read the rules of ${name}@${branch}` }
  const types = rules.trim().split(' ').filter((type) => type.length > 0)
  const protection = types.length === 0 ? await gh(['api', `repos/${name}/branches/${branch}/protection`, '--jq', '.url'], cwd) : undefined
  if (types.includes('pull_request') || protection !== undefined) return { ...base, status: policy ? 'ready' : 'partial', detail: `${branch} needs a pull request to change${policy ? '' : `, and no ${REVIEW_POLICY_FILE} sets the review policy`}`, ...(policy ? {} : { fix: 'bunx guren add review' }) }
  return { ...base, status: types.length > 0 ? 'partial' : 'missing', detail: types.length > 0 ? `${branch} has rules (${types.join(', ')}) but none requires a pull request` : `${branch} has no ruleset or branch protection`, fix: `add a ruleset on ${name} requiring a pull request to ${branch}` }
}

const defaultGh = async (args: readonly string[], cwd: string): Promise<string | undefined> => {
  const result = await runCaptured(['gh', ...args], cwd, { timeoutMs: 30_000 }).catch(() => undefined)
  return result && result.exitCode === 0 && !result.timedOut ? result.stdout : undefined
}

function learn(cwd: string): FactoryStageStatus {
  const ready = existsSync(join(cwd, 'docs/lessons'))
  return {
    stage: 'learn',
    status: ready ? 'ready' : 'missing',
    read: ['docs/lessons/'],
    detail: ready ? 'docs/lessons/ holds the lessons' : 'no docs/lessons/ directory, so no lesson has been kept',
    ...(ready ? {} : { fix: 'bunx guren make:lesson "<rule>" --from <commit>' }),
  }
}

/** Every stage in the order of the line. */
export async function factoryStatus(cwd: string, options: FactoryStatusOptions = {}): Promise<FactoryStatusReport> {
  return {
    reportVersion: FACTORY_STATUS_REPORT_VERSION,
    stages: [
      intake(cwd),
      plan(cwd),
      await implement(cwd),
      await verify(cwd),
      await review(cwd, options.reviewDoc ?? ((root) => syncReviewDoc(root, { check: true }))),
      await merge(cwd, options),
      { stage: 'release', status: 'unknown', read: [], detail: 'release records are not written by this version (RFC 0040 deliverable 7)' },
      learn(cwd),
    ],
  }
}

export function formatFactoryStatus(report: FactoryStatusReport): string {
  const width = Math.max(...report.stages.map((stage) => stage.stage.length))
  return report.stages.map((stage) => `${stage.stage.padEnd(width)}  ${stage.status.padEnd(7)}  ${stage.detail}${stage.fix ? ` (${stage.fix})` : ''}`).join('\n')
}
