import { describe, expect, test } from 'bun:test'

import { PROTOTYPE_BUILD_DIR, prototypeArtifact, renderEvidenceMarkdown, type ChangeEvidence, type PlanEvidence } from '../src/change/evidence'
import { reviewFileEntries } from '../src/add-review'
import { SCREENS_TASK_ID } from '../src/plan/tasks'

const HEAD = 'a'.repeat(40)
const PAGES = `${SCREENS_TASK_ID}/pages`

const plan = (file: string, steps: PlanEvidence['steps']): PlanEvidence => ({
  file,
  hash: 'h1',
  standing: 'open',
  tasks: [SCREENS_TASK_ID],
  unnamed: [],
  steps,
  redRuns: [],
  open: [],
})

describe('prototypeArtifact (RFC 0040 §5)', () => {
  test('should name the build after the head once a screens pages step verified and the build is there', () => {
    const plans = [
      plan('docs/plans/comments/plan.json', [{ id: PAGES, outcome: 'verified', staleContext: false }]),
      plan('docs/plans/tags/plan.json', [{ id: 'task/entity/model.tag/http', outcome: 'verified', staleContext: false }]),
    ]

    expect(prototypeArtifact(plans, HEAD, true)).toEqual({ artifact: `guren-prototype-${HEAD}`, dir: 'dist/prototype', plans: ['docs/plans/comments/plan.json'] })
  })

  test('should name nothing while the pages step did not verify, or no build is there', () => {
    const failed = [plan('docs/plans/comments/plan.json', [{ id: PAGES, outcome: 'failed', staleContext: false }])]
    const verified = [plan('docs/plans/comments/plan.json', [{ id: PAGES, outcome: 'verified', staleContext: false }])]

    expect(prototypeArtifact(failed, HEAD, true)).toBeUndefined()
    expect(prototypeArtifact(verified, HEAD, false)).toBeUndefined()
    expect(prototypeArtifact([], HEAD, true)).toBeUndefined()
  })
})

describe('the prototype in the evidence', () => {
  const evidence: ChangeEvidence = {
    schemaVersion: 1,
    gate: { cwd: '', ok: true, changed: false, stages: [] },
    plans: { atHead: [], evidence: [], status: 'gathered' },
    browser: { configured: false, report: 'unavailable', cases: { passed: 0, failed: 0, skipped: 0, fixme: 0 }, uncovered: [], coverage: 'not-measured' },
    migrationImpact: 'none',
    holds: [],
    eligible: false,
    securityRecords: { unavailable: 'no audit', code: 'no-audit' },
  }

  test('should say where to download the build, and say nothing without one', () => {
    const markdown = renderEvidenceMarkdown({ ...evidence, prototype: { artifact: `guren-prototype-${HEAD}`, dir: PROTOTYPE_BUILD_DIR, plans: ['docs/plans/comments/plan.json'] } })

    expect(markdown).toContain(`### Prototype\n\nThe screens pages step verified, and its build (\`dist/prototype/\`) is what the Change workflow uploads as the \`guren-prototype-${HEAD}\` artifact, kept 30 days.`)
    expect(renderEvidenceMarkdown(evidence)).not.toContain('### Prototype')
  })

  test('should upload the directory the evidence names, under the name it gives, past a failed gate', () => {
    const workflow = reviewFileEntries().find((entry) => entry.path === '.github/workflows/change.yml')!.contents
    const read = workflow.slice(workflow.indexOf('- name: Prototype build\n'), workflow.indexOf('- name: Prototype\n'))
    const upload = workflow.slice(workflow.indexOf('- name: Prototype\n'))

    expect(read).toContain("run: echo \"dir=$(jq -r '.prototype.dir // empty' .guren/evidence/evidence.json)\" >> \"$GITHUB_OUTPUT\"")
    expect(read).toContain('continue-on-error: true')
    expect(upload).toContain("if: ${{ !cancelled() && steps.prototype.outputs.dir != '' }}\n        continue-on-error: true")
    expect(upload).toContain('name: guren-prototype-${{ env.HEAD }}')
    expect(upload).toContain('path: ${{ steps.prototype.outputs.dir }}\n')
    expect(upload).toContain('retention-days: 30')
  })
})
