/**
 * `plan:approve --from-merge` (RFC 0040 §5): the approval of a plan proposed in a pull request, read from GitHub
 * through the person's `gh`, never from git: the pull request that last changed the proposal on the default branch
 * is merged into it, the plan and proposal at its merge commit carry the proposed hash, and an approving review by a
 * person other than its author covers its last head. The answer is cached under `.guren/plans/`, and nothing is
 * committed, so approving takes no second change. An ancestor commit, a direct push or an unreviewed merge approves
 * nothing, and the plan stays `proposed`.
 */
import { isAbsolute, posix, relative, resolve, sep } from 'node:path'

import { CliError } from './cli-error'
import { toPosixRelative } from './discovery'
import { repositoryRoot } from './factory-status'
import { defaultGh, ghRepository, type GhRepository, type GhRunner } from './github-cli'
import { readPlanFile } from './plan-render'
import { planHash } from './plan/identity'
import { planMergeApprovalPath, planPathInApp, planProposalDigest, planProposalPath, PlanProposalSchema, readPlanProposal, writePlanMergeApproval, type PlanMergeApproval } from './plan/proposal'
import { hasBaseline } from './plan/render'
import { PlanSchema } from './plan/schema'

export interface PlanFromMergeReport {
  plan: { file: string; title: string; hash: string }
  approval: Omit<PlanMergeApproval, 'mergeApprovalVersion'>
  /** Where the answer is cached, relative to the application root. */
  cacheFile: string
  dryRun: boolean
}

export interface PlanFromMergeOptions {
  appRoot: string
  cwd?: string
  gh?: GhRunner
  repositoryRoot?: string
  now?: () => Date
  dryRun?: boolean
}

const SHA = /^[0-9a-f]{40}$/u

function parse<T>(text: string): T | undefined {
  try {
    return JSON.parse(text) as T
  } catch {
    return undefined
  }
}

async function api<T>(gh: GhRunner, repository: GhRepository, path: string, cwd: string, jq?: string): Promise<T | undefined> {
  const result = await gh(['api', '--hostname', repository.host, ...(jq ? ['--jq', jq] : []), path], cwd)
  return result.ok ? parse<T>(result.stdout) : undefined
}

/** Every page of a list, one JSON value per line from `jq`; `undefined` when any page fails, so a missing page approves nothing. */
async function apiList<T>(gh: GhRunner, repository: GhRepository, path: string, cwd: string, jq: string): Promise<T[] | undefined> {
  const result = await gh(['api', '--hostname', repository.host, '--paginate', '--jq', `.[] | ${jq} | @json`, path], cwd)
  if (!result.ok) return undefined
  const values = result.stdout.split('\n').filter((line) => line.trim().length > 0).map((line) => parse<T>(line))
  return values.every((value) => value !== undefined) ? (values as T[]) : undefined
}

/** A regular file at a ref, through the contents API; `undefined` when absent there, a symlink, or past the API's inline size. */
async function fileAt(gh: GhRunner, repository: GhRepository, path: string, ref: string, cwd: string): Promise<string | undefined> {
  const encoded = path.split('/').map(encodeURIComponent).join('/')
  const content = await api<string>(gh, repository, `${repository.apiPath}/contents/${encoded}?ref=${encodeURIComponent(ref)}`, cwd, 'if .type == "file" and .encoding == "base64" then .content else null end | @json')
  return typeof content === 'string' ? Buffer.from(content, 'base64').toString('utf8') : undefined
}

interface Review {
  user: string
  type: string
  state: string
  commit: string
  submitted: string | null
}

/**
 * The reviewer whose latest decisive review by the merge approves `head`, a person and not the author. A review
 * submitted after `mergedAt` is left out, since GitHub takes reviews of a merged pull request.
 */
export function approvingReviewer(reviews: readonly Review[], author: string, head: string, mergedAt: string): string | undefined {
  const merged = Date.parse(mergedAt)
  const latest = new Map<string, Review>()
  for (const review of reviews) {
    if (review.state === 'COMMENTED' || review.state === 'PENDING') continue
    if (!review.submitted || !(Date.parse(review.submitted) <= merged)) continue
    latest.set(review.user, review)
  }
  return [...latest.values()].find((review) => review.state === 'APPROVED' && review.commit === head && review.user !== author && review.type === 'User')?.user
}

/** The plan's hash and the proposal's digest in a file pair at a ref, each `undefined` where it is absent or does not parse. */
async function pairAt(gh: GhRunner, repository: GhRepository, files: { plan: string; proposal: string }, ref: string, cwd: string) {
  const [plan, proposal] = await Promise.all([fileAt(gh, repository, files.plan, ref, cwd), fileAt(gh, repository, files.proposal, ref, cwd)])
  const parsedPlan = plan === undefined ? undefined : PlanSchema.safeParse(parse(plan))
  const parsedProposal = proposal === undefined ? undefined : PlanProposalSchema.safeParse(parse(proposal))
  return { hash: parsedPlan?.success ? planHash(parsedPlan.data) : undefined, proposal: parsedProposal?.success ? planProposalDigest(parsedProposal.data) : undefined }
}

export interface PlanMergeCheck {
  gh: GhRunner
  repository: GhRepository
  /** The plan and its proposal, each from the repository root. */
  files: { plan: string; proposal: string }
  hash: string
  digest: string
  cwd: string
  /** How the refusals name the plan in their remedy. */
  planPath: string
}

/**
 * Whether GitHub says a merge approved the proposal, written nowhere: `--from-merge` caches the answer and
 * `change:evidence` (or `change:lane --merge-approvals`) reads it for one run. Each refusal throws a `CliError` that says why the plan stays proposed.
 */
export async function confirmPlanMerge({ gh, repository, files, hash, digest, cwd, planPath }: PlanMergeCheck): Promise<{ pull: number; mergeCommit: string; mergedAt: string; approver: string }> {
  const branch = repository.defaultBranch
  const { plan: planFile, proposal: proposalFile } = files
  const history = await gh(['api', '--hostname', repository.host, '--jq', '.[0].sha | @json', `${repository.apiPath}/commits?path=${encodeURIComponent(proposalFile)}&sha=${encodeURIComponent(branch)}&per_page=1`], cwd)
  if (!history.ok) throw new CliError(`The history of ${proposalFile} on ${branch} could not be read, so the proposal stays proposed: ${history.stderr.trim().split('\n')[0] || 'gh failed'}.`)
  const commit = parse<string>(history.stdout)
  if (!commit || !SHA.test(commit)) throw new CliError(`${proposalFile} is not on ${branch} of ${repository.name}: the proposal approves nothing until its pull request is merged.`)
  const pulls = await apiList<{ number: number; base: string; merged_at: string | null }>(gh, repository, `${repository.apiPath}/commits/${commit}/pulls?per_page=100`, cwd, '{ number, base: .base.ref, merged_at }')
  if (!pulls) throw new CliError(`The pull requests of the commit that put ${proposalFile} on ${branch} (${commit.slice(0, 12)}) could not be read, so the proposal stays proposed. On a private repository the token needs pull-requests: read.`)
  const merged = pulls.find((pull) => pull.base === branch && pull.merged_at)
  if (!merged) throw new CliError(`The commit that put ${proposalFile} on ${branch} (${commit.slice(0, 12)}) came from no merged pull request: a direct push approves nothing. Approve it with guren plan:approve ${planPath}.`)
  const pull = await api<{ author: string; head: string; mergeCommit: string; merged: boolean; mergedAt: string; base: string }>(gh, repository, `${repository.apiPath}/pulls/${merged.number}`, cwd, '{ author: .user.login, head: .head.sha, mergeCommit: .merge_commit_sha, merged, mergedAt: .merged_at, base: .base.ref }')
  if (!pull?.merged || pull.base !== branch || !SHA.test(pull.mergeCommit) || !SHA.test(pull.head) || Number.isNaN(Date.parse(pull.mergedAt))) throw new CliError(`Pull request #${merged.number} is not merged into ${branch}.`)

  // The pair the reviewer saw (the head), the one the merge put on the branch, and the one the branch holds now.
  for (const [ref, where] of [[pull.head, `the head of #${merged.number} (${pull.head.slice(0, 12)})`], [pull.mergeCommit, `the merge of #${merged.number} (${pull.mergeCommit.slice(0, 12)})`], [branch, `the tip of ${branch}`]] as const) {
    const pair = await pairAt(gh, repository, files, ref, cwd)
    if (pair.hash !== hash || pair.proposal !== digest) throw new CliError(`At ${where}, ${planFile} and its proposal are not the ones this checkout proposes at ${hash}: the plan or the proposal was edited after it was proposed, or the branch carries another version. Pull ${branch} and read the plan again.`)
  }

  const reviews = (await apiList<Review>(gh, repository, `${repository.apiPath}/pulls/${merged.number}/reviews?per_page=100`, cwd, '{ user: .user.login, type: .user.type, state, commit: .commit_id, submitted: .submitted_at }'))
  if (!reviews) throw new CliError(`The reviews of pull request #${merged.number} could not be read in full, so the proposal stays proposed.`)
  const approver = approvingReviewer(reviews, pull.author, pull.head, pull.mergedAt)
  if (!approver) throw new CliError(`Pull request #${merged.number} was merged with no approving review of its last head (${pull.head.slice(0, 12)}) by a person other than its author (${pull.author}) before the merge, so the proposal stays proposed. Where there is no second person, approve it with guren plan:approve ${planPath}.`)
  return { pull: merged.number, mergeCommit: pull.mergeCommit, mergedAt: pull.mergedAt, approver }
}

export async function planApproveFromMerge(planPath: string, options: PlanFromMergeOptions): Promise<PlanFromMergeReport> {
  const { path, plan } = await readPlanFile(planPath, options.cwd)
  const appRoot = resolve(options.appRoot)
  if (!hasBaseline(plan)) throw new CliError(`${path} has no baseline, so nothing was proposed: run guren plan:approve ${planPath} --propose first.`)
  const hash = planHash(plan)
  const proposal = (await readPlanProposal(path)).value
  if (proposal?.hash !== hash) throw new CliError(`${path} has no proposal at its hash ${hash}, so no merge can approve it: run guren plan:approve ${planPath} --propose and merge that.`)
  const digest = planProposalDigest(proposal)
  const gh = options.gh ?? defaultGh
  const repository = await ghRepository(gh, appRoot)
  if (!repository) throw new CliError('gh could not name the repository (no gh, no login, or no GitHub remote), so the merge cannot be read.')
  const root = options.repositoryRoot ?? (await repositoryRoot(appRoot))
  const inRepository = (file: string): string | undefined => {
    const relativePath = relative(root, resolve(file))
    return relativePath === '' || isAbsolute(relativePath) || relativePath === '..' || relativePath.startsWith(`..${sep}`) ? undefined : relativePath.split(sep).join('/')
  }
  const planFile = inRepository(path)
  const proposalFile = inRepository(planProposalPath(path))
  if (planFile === undefined || proposalFile === undefined) throw new CliError(`${path} is outside the repository at ${root}.`)
  const { pull, mergeCommit, approver } = await confirmPlanMerge({ gh, repository, files: { plan: planFile, proposal: proposalFile }, hash, digest, cwd: appRoot, planPath })
  const approval = { hash, plan: planPathInApp(path), proposal: digest, repository: `${repository.host}/${repository.name}`, pull, mergeCommit, approver, approvedAt: (options.now ?? (() => new Date()))().toISOString() }
  if (!options.dryRun) await writePlanMergeApproval(path, approval)
  return { plan: { file: posix.basename(planFile), title: plan.title, hash }, approval, cacheFile: toPosixRelative(appRoot, planMergeApprovalPath(path)), dryRun: options.dryRun === true }
}

export function formatPlanFromMerge(report: PlanFromMergeReport): string {
  const { approval } = report
  const by = `${approval.approver}'s review of pull request #${approval.pull} in ${approval.repository}, merged as ${approval.mergeCommit.slice(0, 12)}`
  return [
    `${report.plan.title} (${report.plan.file})`,
    '',
    ...(report.dryRun
      ? [`Would approve ${report.plan.hash} by ${by}.`, `Dry run: nothing was written to ${report.cacheFile}.`]
      : [`Approved ${report.plan.hash} by ${by}.`, `Cached in ${report.cacheFile} (git-ignored); a fresh clone runs --from-merge again.`]),
  ].join('\n')
}
