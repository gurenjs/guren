/**
 * The pull request and issue decisions of the listener (RFC 0040 §12): a review bound to the head the person
 * confirmed, posted with that SHA as its `commit_id`, and an issue's triage (labels, assigning oneself, closing). Both
 * read the target again through the person's `gh` at the click and refuse one that moved or closed; every value the
 * person wrote reaches `gh` as one argument of an argv, never a shell.
 */
import { z } from 'zod'

import { answer, decisionPage, decisionRows, finishDecision, GRANT, grantConfirmation, logDecisionStart, refusedPage, type DecisionContext, type DecisionLogEntry } from './dev-center-decision-page'
import { escapeHtml } from './docs-render'
import { ghRepository, type GhRepository } from './github-cli'

const SHA = /^[0-9a-f]{40}$/u
const TEXT_LIMIT = 8000
const LABEL = /^[^,\r\n]+$/u

export const PullReviewSchema = z.object({
  action: z.literal('pr-review'),
  repository: z.string().min(1).max(300),
  pull: z.number().int().positive(),
  head: z.string().regex(SHA),
  event: z.enum(['approve', 'request-changes']),
  body: z.string().max(TEXT_LIMIT).optional(),
  grant: z.string().regex(GRANT),
}).strict()

export const IssueTriageSchema = z.object({
  action: z.literal('issue-triage'),
  repository: z.string().min(1).max(300),
  issue: z.number().int().positive(),
  labels: z.array(z.string().trim().min(1).max(50).regex(LABEL)).max(10),
  assign: z.boolean(),
  close: z.enum(['completed', 'not planned']).optional(),
  grant: z.string().regex(GRANT),
}).strict()

type PullReview = z.infer<typeof PullReviewSchema>
type IssueTriage = z.infer<typeof IssueTriageSchema>

interface PullState { title: string; author: string; head: string; state: string; merged: boolean }
interface IssueState { title: string; state: string; stateReason: string | null; labels: string[]; assignees: string[]; isPull: boolean }

function parse<T>(text: string): T | undefined {
  try {
    return JSON.parse(text) as T
  } catch {
    return undefined
  }
}

const repositoryName = (repository: GhRepository): string => `${repository.host}/${repository.name}`

async function api<T>(ctx: DecisionContext, repository: GhRepository, path: string, jq: string): Promise<T | undefined> {
  const result = await ctx.gh(['api', '--hostname', repository.host, '--jq', jq, path], ctx.cwd)
  return result.ok ? parse<T>(result.stdout) : undefined
}

const readPull = (ctx: DecisionContext, repository: GhRepository, pull: number) =>
  api<PullState>(ctx, repository, `${repository.apiPath}/pulls/${pull}`, '{ title, author: .user.login, head: .head.sha, state, merged }')

const readIssue = (ctx: DecisionContext, repository: GhRepository, issue: number) =>
  api<IssueState>(ctx, repository, `${repository.apiPath}/issues/${issue}`, '{ title, state, stateReason: .state_reason, labels: [.labels[].name], assignees: [.assignees[].login], isPull: (.pull_request != null) }')

const number = (value: string | null): number | undefined => (value !== null && /^[1-9]\d{0,9}$/u.test(value) ? Number(value) : undefined)

/** The confirmation of a review: the pull request as `gh` reads it now, with the head the review will be bound to. */
export async function confirmPull(ctx: DecisionContext, url: URL): Promise<Response> {
  const pull = number(url.searchParams.get('pull'))
  if (pull === undefined) return refusedPage('The link names no pull request.')
  const seen = url.searchParams.get('head')
  const repository = await ghRepository(ctx.gh, ctx.cwd)
  if (!repository) return refusedPage('gh could not name the repository (no gh, no login, or no GitHub remote), so the pull request cannot be read.')
  const state = await readPull(ctx, repository, pull)
  if (!state || !SHA.test(state.head)) return refusedPage(`Pull request #${pull} could not be read through gh.`)
  if (state.state !== 'open') return refusedPage(`Pull request #${pull} is ${state.merged ? 'merged' : 'closed'}, so it takes no review here.`)
  // The change page's evidence describes the head it read; a push since then is a change nobody has read the evidence of.
  if (seen !== null && seen !== state.head) return refusedPage(`Pull request #${pull} gained a commit since the change page read its evidence (head ${state.head.slice(0, 12)}, not ${seen.slice(0, 12)}). Refresh the change page, read it again, and review from there.`)
  const body = [
    `<h1>Review #${pull} ${escapeHtml(state.title)}</h1>`,
    '<p>Confirming posts your review through gh, bound to the head below. It is refused if the pull request gained a commit or closed since.</p>',
    decisionRows([['Repository', repositoryName(repository)], ['Pull request', `#${pull}`], ['Author', state.author], ['Head', state.head]]),
    '<fieldset><legend>Your review</legend><label><input type="radio" name="event" value="approve"> Approve</label><br><label><input type="radio" name="event" value="request-changes"> Request changes</label></fieldset>',
    '<p><label for="body">What you write on the review (required to request changes)</label></p><textarea id="body" maxlength="8000"></textarea>',
    '<button id="confirm" type="button">Confirm review</button>',
    '<p id="status" role="status"></p>',
  ].join('')
  return decisionPage(`Review #${pull}`, body, { token: ctx.token, payload: grantConfirmation(ctx, { action: 'pr-review', repository: repositoryName(repository), pull, head: state.head }) })
}

/** The confirmation of a triage: the issue as `gh` reads it now, with the changes the person may make. */
export async function confirmIssue(ctx: DecisionContext, url: URL): Promise<Response> {
  const issue = number(url.searchParams.get('issue'))
  if (issue === undefined) return refusedPage('The link names no issue.')
  const repository = await ghRepository(ctx.gh, ctx.cwd)
  if (!repository) return refusedPage('gh could not name the repository (no gh, no login, or no GitHub remote), so the issue cannot be read.')
  const state = await readIssue(ctx, repository, issue)
  if (!state) return refusedPage(`Issue #${issue} could not be read through gh.`)
  if (state.isPull) return refusedPage(`#${issue} is a pull request; review it from its change page.`)
  if (state.state !== 'open') return refusedPage(`Issue #${issue} is closed.`)
  const body = [
    `<h1>Triage #${issue} ${escapeHtml(state.title)}</h1>`,
    '<p>Confirming applies what you choose below through gh. It is refused if the issue closed since.</p>',
    decisionRows([['Repository', repositoryName(repository)], ['Issue', `#${issue}`], ['Labels', state.labels.join(', ') || 'none'], ['Assignees', state.assignees.join(', ') || 'none']]),
    '<p><label for="labels">Labels to add, separated by commas (each must exist in the repository)</label></p><input type="text" id="labels" maxlength="600">',
    '<p><label><input type="checkbox" id="assign"> Assign it to me</label></p>',
    '<p><label for="close">Close it</label></p><select id="close"><option value="">Keep it open</option><option value="completed">Close as completed</option><option value="not planned">Close as not planned</option></select>',
    '<button id="confirm" type="button">Confirm triage</button>',
    '<p id="status" role="status"></p>',
  ].join('')
  return decisionPage(`Triage #${issue}`, body, { token: ctx.token, payload: grantConfirmation(ctx, { action: 'issue-triage', repository: repositoryName(repository), issue }) })
}

/** The repository `gh` names now, refused unless it is the one the confirmation showed. */
async function sameRepository(ctx: DecisionContext, confirmed: string): Promise<GhRepository | string> {
  const repository = await ghRepository(ctx.gh, ctx.cwd)
  if (!repository) return 'gh could not name the repository, so nothing was run.'
  return repositoryName(repository) === confirmed ? repository : `gh now names ${repositoryName(repository)}, not ${confirmed}, so nothing was run.`
}

const firstLine = (text: string): string => text.trim().split('\n')[0] ?? ''

/** One field of the CSV `gh issue edit --add-label` parses its value as, quoted so a `"` in a label stays in it. */
const csvField = (label: string): string => `"${label.replaceAll('"', '""')}"`

export async function decidePull(ctx: DecisionContext, decision: PullReview): Promise<Response> {
  const text = decision.body?.trim() ?? ''
  const target = `${decision.repository}#${decision.pull}`
  const entry = (outcome: DecisionLogEntry['outcome'], message?: string): DecisionLogEntry => ({
    at: ctx.now().toISOString(), action: 'pr-review', target, head: decision.head, detail: decision.event, ...(text ? { reason: text } : {}), outcome, ...(message ? { message } : {}),
  })
  const fallback = 'The review was not posted.'
  if (decision.event === 'request-changes' && !text) return answer(400, { error: { code: 'body', message: 'Requesting changes needs a text saying what has to change.' } })
  const repository = await sameRepository(ctx, decision.repository)
  if (typeof repository === 'string') return finishDecision(ctx, 409, entry('refused', repository), fallback)
  const refused = await logDecisionStart(ctx, entry('started'), 'the review')
  if (refused) return refused
  // Read last, right before the post: GitHub takes a review for any commit of the pull request, with no precondition
  // on its head, so a push landing between this read and the post leaves the review on the confirmed commit.
  const state = await readPull(ctx, repository, decision.pull)
  if (!state) return finishDecision(ctx, 409, entry('refused', `Pull request #${decision.pull} could not be read through gh.`), fallback)
  if (state.state !== 'open') return finishDecision(ctx, 409, entry('moved', `Pull request #${decision.pull} closed since the confirmation was shown.`), fallback)
  if (state.head !== decision.head) return finishDecision(ctx, 409, entry('moved', `Pull request #${decision.pull} gained a commit since the confirmation was shown (head ${state.head.slice(0, 12)}). Open it again to review the new head.`), fallback)
  // `-f` sends each value as a string as written: no `@file` reading, no type conversion.
  const event = decision.event === 'approve' ? 'APPROVE' : 'REQUEST_CHANGES'
  const result = await ctx.gh(['api', '--hostname', repository.host, '--method', 'POST', `${repository.apiPath}/pulls/${decision.pull}/reviews`, '-f', `commit_id=${decision.head}`, '-f', `event=${event}`, ...(text ? ['-f', `body=${text}`] : [])], ctx.cwd)
  if (!result.ok) return finishDecision(ctx, 502, entry('failed', `gh refused the review: ${firstLine(result.stderr) || 'no message'}`), fallback)
  return finishDecision(ctx, 200, entry('done', `${decision.event === 'approve' ? 'Approved' : 'Requested changes on'} #${decision.pull} at ${decision.head.slice(0, 12)}.`), fallback)
}

export async function decideIssue(ctx: DecisionContext, decision: IssueTriage): Promise<Response> {
  const labels = [...new Set(decision.labels.map((label) => label.trim()))]
  const target = `${decision.repository}#${decision.issue}`
  const detail = [labels.length ? `labels: ${labels.join(', ')}` : '', decision.assign ? 'assign: me' : '', decision.close ? `close: ${decision.close}` : ''].filter((part) => part.length > 0).join('; ')
  const entry = (outcome: DecisionLogEntry['outcome'], message?: string): DecisionLogEntry => ({
    at: ctx.now().toISOString(), action: 'issue-triage', target, detail, outcome, ...(message ? { message } : {}),
  })
  const fallback = 'The issue was not changed.'
  if (!labels.length && !decision.assign && !decision.close) return answer(400, { error: { code: 'nothing', message: 'Add a label, assign it, or close it.' } })
  const repository = await sameRepository(ctx, decision.repository)
  if (typeof repository === 'string') return finishDecision(ctx, 409, entry('refused', repository), fallback)
  const state = await readIssue(ctx, repository, decision.issue)
  if (!state) return finishDecision(ctx, 409, entry('refused', `Issue #${decision.issue} could not be read through gh.`), fallback)
  if (state.isPull) return finishDecision(ctx, 409, entry('refused', `#${decision.issue} is a pull request.`), fallback)
  if (state.state !== 'open') return finishDecision(ctx, 409, entry('moved', `Issue #${decision.issue} closed since the confirmation was shown.`), fallback)
  const refused = await logDecisionStart(ctx, entry('started'), 'the triage')
  if (refused) return refused
  const repo = repositoryName(repository)
  // Each value is joined into its flag as `--flag=value`, so one starting with `-` stays a value.
  if (labels.length || decision.assign) {
    const edited = await ctx.gh(['issue', 'edit', String(decision.issue), '--repo', repo, ...(labels.length ? [`--add-label=${labels.map(csvField).join(',')}`] : []), ...(decision.assign ? ['--add-assignee=@me'] : [])], ctx.cwd)
    if (!edited.ok) return finishDecision(ctx, 502, entry('failed', `gh refused the edit, so nothing was closed: ${firstLine(edited.stderr) || 'no message'}`), fallback)
  }
  if (decision.close) {
    const closed = await ctx.gh(['issue', 'close', String(decision.issue), '--repo', repo, `--reason=${decision.close}`], ctx.cwd)
    const applied = labels.length || decision.assign ? ' (the labels and the assignment were applied)' : ''
    if (!closed.ok) return finishDecision(ctx, 502, entry('failed', `gh refused to close it${applied}: ${firstLine(closed.stderr) || 'no message'}`), fallback)
    // gh exits 0 on an issue already closed, whatever its reason: what GitHub holds now is the outcome.
    const after = await readIssue(ctx, repository, decision.issue)
    const wanted = decision.close === 'not planned' ? 'not_planned' : 'completed'
    if (after?.state !== 'closed' || after.stateReason !== wanted) return finishDecision(ctx, 409, entry('failed', `Issue #${decision.issue} reads ${after ? `${after.state}${after.stateReason ? ` as ${after.stateReason.replace('_', ' ')}` : ''}` : 'unreadable'} after the close, not closed as ${decision.close}${applied}.`), fallback)
  }
  return finishDecision(ctx, 200, entry('done', `Triaged #${decision.issue}: ${detail}.`), fallback)
}
