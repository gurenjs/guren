/**
 * A plan proposed for approval by merging its pull request (RFC 0040 §5): `plan:approve --propose` writes
 * `proposal.json` beside the plan with what an approval would bind (the hash, the `alter` readings, the elements
 * accepted without a behaviour) and never `approvals.json`, so a CLI that predates the proposal reads the plan as
 * unapproved. `plan:approve --from-merge` asks GitHub whether a person other than the author approved the pull
 * request that merged it, and keeps the answer under `.guren/plans/`, recomputed on a fresh clone.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'

import { z } from 'zod'

import { planSiblingPath, planSlug, readBesideRecord, writeFileAtomic, type BesideRecordRead } from './beside'
import { canonicalJson } from './identity'
import { ensurePlanStateIgnored, PLAN_STATE_DIR } from './state'

const PROPOSAL_VERSION = 1
const MERGE_APPROVAL_VERSION = 1

const ReadingSchema = z.object({
  element: z.string(),
  label: z.string(),
  property: z.string(),
  planned: z.string().optional(),
  verdict: z.enum(['match', 'differ', 'unknown']),
})

export const PlanProposalSchema = z.object({
  proposalVersion: z.literal(PROPOSAL_VERSION),
  /** `planHash()` of the proposed plan, baseline included. */
  hash: z.string(),
  proposedAt: z.string(),
  proposedBy: z.string().optional(),
  readings: z.object({ baseline: z.string(), properties: z.array(ReadingSchema) }).optional(),
  acceptedWithoutBehaviour: z.array(z.string()).optional(),
})

export type PlanProposal = z.infer<typeof PlanProposalSchema>

export const PlanMergeApprovalSchema = z.object({
  mergeApprovalVersion: z.literal(MERGE_APPROVAL_VERSION),
  hash: z.string(),
  /** The plan's path from its application root, so the answer does not carry over to another plan of the same slug. */
  plan: z.string(),
  /** {@link planProposalDigest} of the proposal the merge carried, so a proposal edited after it approves nothing. */
  proposal: z.string(),
  /** `owner/repo` on its host. */
  repository: z.string(),
  pull: z.number().int().positive(),
  mergeCommit: z.string(),
  /** The login of the person whose review approved the pull request's last head. */
  approver: z.string(),
  approvedAt: z.string(),
})

export type PlanMergeApproval = z.infer<typeof PlanMergeApprovalSchema>

/** A digest of everything a proposal binds, read the same whatever its key order or whitespace. */
export function planProposalDigest(proposal: PlanProposal): string {
  return createHash('sha256').update(canonicalJson(proposal), 'utf8').digest('hex')
}

/** The plan's path from {@link planAppRoot}, as the merge approval names it. */
export function planPathInApp(planPath: string): string {
  return relative(planAppRoot(planPath), resolve(planPath)).split(sep).join('/')
}

export function planProposalPath(planPath: string): string {
  return planSiblingPath(planPath, 'proposal')
}

export function readPlanProposal(planPath: string): Promise<BesideRecordRead<PlanProposal>> {
  return readBesideRecord(planProposalPath(planPath), PlanProposalSchema, 'plan proposal')
}

export async function writePlanProposal(planPath: string, proposal: Omit<PlanProposal, 'proposalVersion'>): Promise<void> {
  await writeFileAtomic(planProposalPath(planPath), `${JSON.stringify({ proposalVersion: PROPOSAL_VERSION, ...proposal }, null, 2)}\n`)
}

/** The application a plan belongs to: the nearest directory above it holding a `package.json`, else its own directory. */
export function planAppRoot(planPath: string): string {
  const start = dirname(resolve(planPath))
  for (let dir = start; ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'package.json'))) return dir
    if (dirname(dir) === dir) return start
  }
}

/**
 * Under the git-ignored state directory of the plan's {@link planAppRoot}: GitHub's answer, recomputed by
 * `--from-merge` on a fresh clone. The writer and every standing reader find it from the plan alone.
 */
export function planMergeApprovalPath(planPath: string): string {
  return join(planAppRoot(planPath), PLAN_STATE_DIR, `${planSlug(planPath)}.merge-approval.json`)
}

/** The cached answer; one that will not read is `undefined`, since `--from-merge` can always ask again. */
export async function readPlanMergeApproval(planPath: string): Promise<PlanMergeApproval | undefined> {
  return (await readBesideRecord(planMergeApprovalPath(planPath), PlanMergeApprovalSchema, 'plan merge approval')).value
}

export async function writePlanMergeApproval(planPath: string, approval: Omit<PlanMergeApproval, 'mergeApprovalVersion'>): Promise<void> {
  await ensurePlanStateIgnored(planAppRoot(planPath))
  await writeFileAtomic(planMergeApprovalPath(planPath), `${JSON.stringify({ mergeApprovalVersion: MERGE_APPROVAL_VERSION, ...approval }, null, 2)}\n`)
}
