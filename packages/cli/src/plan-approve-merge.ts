/**
 * `plan:approve --from-merge` (RFC 0040 §5): the approval of a plan proposed in a pull request, read from GitHub
 * through the person's `gh`, never from git: the pull request that last changed the proposal on the default branch
 * is merged into it, the plan and proposal at its merge commit carry the proposed hash, and an approving review by a
 * person other than its author covers its last head. The answer is cached under `.guren/plans/`, and nothing is
 * committed, so approving takes no second change. An ancestor commit, a direct push or an unreviewed merge approves
 * nothing, and the plan stays `proposed`.
 */
import { posix, relative, resolve, sep } from 'node:path'

import { CliError } from './cli-error'
import { toPosixRelative } from './discovery'
import { repositoryRoot } from './factory-status'
import { defaultGh, ghRepository, type GhRepository, type GhRunner } from './github-cli'
import { readPlanFile } from './plan-render'
import { planHash } from './plan/identity'
import { planMergeApprovalPath, planProposalPath, readPlanProposal, writePlanMergeApproval, type PlanMergeApproval } from './plan/proposal'
import { hasBaseline } from './plan/render'
import { PlanSchema } from './plan/schema'

export interface PlanFromMergeReport {
  plan: { file: string; title: string; hash: string }
  approval: Omit<PlanMergeApproval, 'mergeApprovalVersion'>
  /** Where the answer is cached, relative to the application root. */
  cacheFile: string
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

/** A file at a commit, through the contents API; `undefined` when absent there. */
async function fileAt(gh: GhRunner, repository: GhRepository, path: string, ref: string, cwd: string): Promise<string | undefined> {
  const encoded = path.split('/').map(encodeURIComponent).join('/')
  const content = await api<string>(gh, repository, `${repository.apiPath}/contents/${encoded}?ref=${ref}`, cwd, '.content | @json')
  return typeof content === 'string' ? Buffer.from(content, 'base64').toString('utf8') : undefined
}

interface Review {
  user: string
  type: string
  state: string
  commit: string
}

/** The reviewer whose latest decisive review approves `head`, a person and not the author; reviews only comment otherwise. */
export function approvingReviewer(reviews: readonly Review[], author: string, head: string): string | undefined {
  const latest = new Map<string, Review>()
  for (const review of reviews) if (review.state !== 'COMMENTED' && review.state !== 'PENDING') latest.set(review.user, review)
  return [...latest.values()].find((review) => review.state === 'APPROVED' && review.commit === head && review.user !== author && review.type === 'User')?.user
}

export async function planApproveFromMerge(planPath: string, options: PlanFromMergeOptions): Promise<PlanFromMergeReport> {
  const { path, plan } = await readPlanFile(planPath, options.cwd)
  const appRoot = resolve(options.appRoot)
  if (!hasBaseline(plan)) throw new CliError(`${path} has no baseline, so nothing was proposed: run guren plan:approve ${planPath} --propose first.`)
  const hash = planHash(plan)
  const proposal = (await readPlanProposal(path)).value
  if (proposal?.hash !== hash) throw new CliError(`${path} has no proposal at its hash ${hash}, so no merge can approve it: run guren plan:approve ${planPath} --propose and merge that.`)
  const gh = options.gh ?? defaultGh
  const repository = await ghRepository(gh, appRoot)
  if (!repository) throw new CliError('gh could not name the repository (no gh, no login, or no GitHub remote), so the merge cannot be read.')
  const root = options.repositoryRoot ?? (await repositoryRoot(appRoot))
  const inRepository = (file: string) => relative(root, resolve(file)).split(sep).join('/')
  const planFile = inRepository(path)
  const proposalFile = inRepository(planProposalPath(path))
  if (planFile.startsWith('../') || proposalFile.startsWith('../')) throw new CliError(`${path} is outside the repository at ${root}.`)

  const commit = await api<string>(gh, repository, `${repository.apiPath}/commits?path=${encodeURIComponent(proposalFile)}&sha=${encodeURIComponent(repository.defaultBranch)}&per_page=1`, appRoot, '.[0].sha | @json')
  if (!commit || !SHA.test(commit)) throw new CliError(`${proposalFile} is not on ${repository.defaultBranch} of ${repository.name}: the proposal approves nothing until its pull request is merged.`)
  const pulls = await api<Array<{ number: number; base: string; merged_at: string | null }>>(gh, repository, `${repository.apiPath}/commits/${commit}/pulls`, appRoot, '[.[] | { number, base: .base.ref, merged_at }]') ?? []
  const merged = pulls.find((pull) => pull.base === repository.defaultBranch && pull.merged_at)
  if (!merged) throw new CliError(`The commit that put ${proposalFile} on ${repository.defaultBranch} (${commit.slice(0, 12)}) came from no merged pull request: a direct push approves nothing. Approve it with guren plan:approve ${planPath}.`)
  const pull = await api<{ author: string; head: string; mergeCommit: string; merged: boolean; base: string }>(gh, repository, `${repository.apiPath}/pulls/${merged.number}`, appRoot, '{ author: .user.login, head: .head.sha, mergeCommit: .merge_commit_sha, merged, base: .base.ref }')
  if (!pull?.merged || pull.base !== repository.defaultBranch || !SHA.test(pull.mergeCommit) || !SHA.test(pull.head)) throw new CliError(`Pull request #${merged.number} is not merged into ${repository.defaultBranch}.`)

  // The plan and the proposal the merge put on the default branch, which must be the ones proposed.
  const [mergedPlan, mergedProposal] = await Promise.all([fileAt(gh, repository, planFile, pull.mergeCommit, appRoot), fileAt(gh, repository, proposalFile, pull.mergeCommit, appRoot)])
  const parsedPlan = mergedPlan === undefined ? undefined : PlanSchema.safeParse(parse(mergedPlan))
  const mergedHash = parsedPlan?.success ? planHash(parsedPlan.data) : undefined
  const proposedHash = mergedProposal === undefined ? undefined : parse<{ hash?: unknown }>(mergedProposal)?.hash
  if (mergedHash !== hash || proposedHash !== hash) throw new CliError(`At the merge of #${merged.number} (${pull.mergeCommit.slice(0, 12)}), ${planFile} and its proposal do not carry the hash ${hash} this checkout proposes: the plan was edited after it was proposed, or the merge carried another version.`)

  const reviews = await api<Review[]>(gh, repository, `${repository.apiPath}/pulls/${merged.number}/reviews?per_page=100`, appRoot, '[.[] | { user: .user.login, type: .user.type, state, commit: .commit_id }]') ?? []
  const approver = approvingReviewer(reviews, pull.author, pull.head)
  if (!approver) throw new CliError(`Pull request #${merged.number} was merged with no approving review of its last head (${pull.head.slice(0, 12)}) by a person other than its author (${pull.author}), so the proposal stays proposed. Where there is no second person, approve it with guren plan:approve ${planPath}.`)

  const approval = { hash, repository: `${repository.host}/${repository.name}`, pull: merged.number, mergeCommit: pull.mergeCommit, approver, approvedAt: (options.now ?? (() => new Date()))().toISOString() }
  if (!options.dryRun) await writePlanMergeApproval(appRoot, path, approval)
  return { plan: { file: posix.basename(planFile), title: plan.title, hash }, approval, cacheFile: toPosixRelative(appRoot, planMergeApprovalPath(appRoot, path)) }
}

export function formatPlanFromMerge(report: PlanFromMergeReport): string {
  const { approval } = report
  return [
    `${report.plan.title} (${report.plan.file})`,
    '',
    `Approved ${report.plan.hash} by ${approval.approver}'s review of pull request #${approval.pull} in ${approval.repository}, merged as ${approval.mergeCommit.slice(0, 12)}.`,
    `Cached in ${report.cacheFile} (git-ignored); a fresh clone runs --from-merge again.`,
  ].join('\n')
}
