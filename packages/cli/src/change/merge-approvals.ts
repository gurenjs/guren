/**
 * Approval by merge read in a fresh clone (RFC 0040 §5): `plan:approve --from-merge` caches its answer under the
 * git-ignored `.guren/plans/`, so CI has no cache and asks GitHub through `gh` again, by the same check, writing nothing.
 */
import { CliError } from '../cli-error'
import { defaultGh, ghRepository, type GhRepository, type GhRunner } from '../github-cli'
import { confirmPlanMerge } from '../plan-approve-merge'
import type { PlanMergeReading } from '../plan/approvals'

export type MergeApprovalReading = { approved: PlanMergeReading } | { refused: string }

export interface MergeApprovalQuery {
  /** The plan's path from the application root, as the cache names it. */
  plan: string
  /** The plan and its proposal from the repository root, as GitHub names them. */
  files: { plan: string; proposal: string }
  hash: string
  /** `planProposalDigest()` of the proposal the head holds. */
  digest: string
}

export type MergeApprovalReader = (query: MergeApprovalQuery) => Promise<MergeApprovalReading>

/** One repository lookup per reader; a plan `gh` cannot read stays proposed with the reason. */
export function mergeApprovalReader(cwd: string, gh: GhRunner = defaultGh): MergeApprovalReader {
  let repository: Promise<GhRepository | undefined> | undefined
  return async ({ plan, files, hash, digest }) => {
    repository ??= ghRepository(gh, cwd).catch(() => undefined)
    const found = await repository
    if (!found) return { refused: 'gh could not name the repository (no gh, no login or token, or no GitHub remote), so whether a merge approved the plan was not read.' }
    try {
      const merged = await confirmPlanMerge({ gh, repository: found, files, hash, digest, cwd, planPath: plan })
      return { approved: { hash, plan, proposal: digest, repository: `${found.host}/${found.name}`, pull: merged.pull, mergeCommit: merged.mergeCommit, approver: merged.approver, approvedAt: merged.mergedAt } }
    } catch (error) {
      return { refused: error instanceof CliError ? error.message : `the merge could not be read: ${error instanceof Error ? error.message : String(error)}` }
    }
  }
}
