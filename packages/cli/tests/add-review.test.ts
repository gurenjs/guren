import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { addReview, REVIEW_LANE_LABELS, reviewFileEntries, reviewNextSteps, runsBareGate, scriptSetsDecisions } from '../src/add-review'
import { readReviewPolicySource } from '../src/change/review-policy'
import { builtinSubCommands } from '../src/commands'
import { PLAN_COMMAND_CLASSES } from '../src/plan/command-allowlist'
import { createTempRoot } from './helpers'

const ROOT_PREFIX = 'guren-add-review-'
let ROOT: string
let apps = 0

beforeAll(async () => {
  ROOT = await createTempRoot(ROOT_PREFIX)
})

afterAll(async () => {
  await rm(ROOT, { recursive: true, force: true })
})

async function createApp(): Promise<string> {
  const app = join(ROOT, `app-${apps++}`)
  await mkdir(app, { recursive: true })
  return app
}

const WRITTEN = ['guren.review.ts', '.github/workflows/change.yml', '.github/workflows/sweep.yml', '.github/workflows/deploy.yml', '.github/pull_request_template.md', '.github/ISSUE_TEMPLATE/feature.md', '.github/ISSUE_TEMPLATE/defect.md']

describe('guren add review', () => {
  test('should write the workflow and the templates as shipped', async () => {
    const app = await createApp()
    const result = await addReview({ cwd: app })

    expect(result.created.map((path) => path.slice(app.length + 1))).toEqual(WRITTEN)
    for (const entry of reviewFileEntries()) expect(await readFile(join(app, entry.path), 'utf8')).toBe(entry.contents)
    // No application here: a block written from nothing would read as a current one.
    expect(result.reviewDoc).toEqual({ failed: expect.stringContaining('the application could not be read') })
    expect(await Bun.file(join(app, 'REVIEW.md')).exists()).toBe(false)
    expect(reviewNextSteps(result)[0]).toContain('REVIEW.md was not written')
  })

  test('should write APPROVAL_POLICY.md for an app whose harness has the Cursor component', async () => {
    const app = await createApp()
    await mkdir(join(app, '.cursor/rules'), { recursive: true })
    await writeFile(join(app, '.cursor/rules/guren-comments.mdc'), 'managed\n', 'utf8')

    const result = await addReview({ cwd: app })

    expect(result.created.map((path) => path.slice(app.length + 1))).toContain('APPROVAL_POLICY.md')
    expect(await readFile(join(app, 'APPROVAL_POLICY.md'), 'utf8')).toContain('eligible for low')
    expect((await addReview({ cwd: await createApp() })).created.map((path) => path.endsWith('APPROVAL_POLICY.md'))).not.toContain(true)
  })

  test('should leave a REVIEW.md that exists alone, --force or not', async () => {
    const app = await createApp()
    await writeFile(join(app, 'REVIEW.md'), 'Our own rules.\n', 'utf8')

    const result = await addReview({ cwd: app, force: true, overwritten: [] })

    expect(result.reviewDoc).toBe('kept')
    expect(await readFile(join(app, 'REVIEW.md'), 'utf8')).toBe('Our own rules.\n')
    expect(reviewNextSteps(result)[0]).toContain('REVIEW.md exists and was left as it is')
  })

  test('should ship a policy that change:lane reads whole', () => {
    const policy = reviewFileEntries().find((entry) => entry.path === 'guren.review.ts')!.contents

    expect(readReviewPolicySource(policy)).toEqual({ state: 'read', policy: { approvals: { low: 0, medium: 1, high: 2 }, identities: 'auto', merge: { low: 'person' } } })
  })

  test('should keep what is there on a re-run, and replace it under --force', async () => {
    const app = await createApp()
    await mkdir(join(app, '.github'), { recursive: true })
    await writeFile(join(app, '.github/pull_request_template.md'), 'Our own template.\n', 'utf8')

    const kept = await addReview({ cwd: app })
    const before = await readFile(join(app, '.github/pull_request_template.md'), 'utf8')
    const overwritten: string[] = []
    const forced = await addReview({ cwd: app, force: true, overwritten })

    // Every file but the template that was already there, then every file.
    expect(kept.created).toHaveLength(WRITTEN.length - 1)
    expect(before).toBe('Our own template.\n')
    expect(forced.created).toHaveLength(WRITTEN.length)
    expect(overwritten).toContain(join(app, '.github/pull_request_template.md'))
    expect(await readFile(join(app, '.github/pull_request_template.md'), 'utf8')).toContain('lane:low')
  })

  test('should refuse an application below the root of its repository, writing nothing', async () => {
    const repo = await createApp()
    await Bun.spawn(['git', 'init', '-q'], { cwd: repo }).exited
    const app = join(repo, 'apps/web')
    await mkdir(app, { recursive: true })

    await expect(addReview({ cwd: app })).rejects.toThrow('GitHub would never run a workflow there')
    expect(await Bun.file(join(app, '.github/workflows/change.yml')).exists()).toBe(false)
  })

  test('should read a bare gate step in any form, and not a comment naming it', () => {
    expect(runsBareGate('      - run: bunx guren gate --deps\n')).toBe(true)
    expect(runsBareGate('        run: |\n          bunx guren gate\n')).toBe(true)
    expect(runsBareGate('        run: "bun x guren gate --deps"\n')).toBe(true)
    expect(runsBareGate('        run: bunx guren  gate\n')).toBe(true)
    expect(runsBareGate('      # `bunx guren gate` runs the same stages locally.\n        run: bunx guren change:evidence\n')).toBe(false)
    expect(runsBareGate('      - run: bun run verify # formerly bunx guren gate\n')).toBe(false)
    expect(runsBareGate('      - name: Replacement for guren gate\n')).toBe(false)
  })

  test('should say the gate runs twice while the scaffolded CI still runs it', async () => {
    const app = await createApp()
    await mkdir(join(app, '.github/workflows'), { recursive: true })
    await writeFile(join(app, '.github/workflows/ci.yml'), await readFile(join(import.meta.dir, '../../create-app/templates/default/.github/workflows/ci.yml'), 'utf8'), 'utf8')

    expect((await addReview({ cwd: app })).duplicateGate).toBe(true)
    expect((await addReview({ cwd: await createApp() })).duplicateGate).toBe(false)
  })

  test('should give the evidence step a key made for the run, since the tests boot the app and .env is not committed', () => {
    const workflow = reviewFileEntries().find((entry) => entry.path === '.github/workflows/change.yml')!.contents
    const steps = (Bun.YAML.parse(workflow) as { jobs: Record<string, { steps: Array<{ name?: string; run?: string }> }> }).jobs.change!.steps
    const key = steps.findIndex((step) => step.run?.trim() === 'echo "APP_KEY=base64:$(openssl rand -base64 32)" >> "$GITHUB_ENV"')

    expect(key).toBeGreaterThan(-1)
    expect(key).toBeLessThan(steps.findIndex((step) => step.name === 'Change evidence'))
  })

  test('should check out the head with its history, and keep the summary and the record past a failed gate', async () => {
    const workflow = reviewFileEntries().find((entry) => entry.path === '.github/workflows/change.yml')!.contents

    expect(workflow).toContain('ref: ${{ env.HEAD }}')
    expect(workflow).toContain('fetch-depth: 0')
    expect(workflow).toContain('bunx guren change:evidence --base "$BASE" --head "$HEAD" "${args[@]}"\n')
    expect(workflow.match(/if: \$\{\{ !cancelled\(\) && hashFiles\('\.guren\/evidence\/[a-z.]+'\) != '' \}\}\n {8}continue-on-error: true/g)).toHaveLength(4)
    // The record is the base later changes are compared with, so only the evidence the change page reads expires.
    const record = workflow.slice(workflow.indexOf('- name: Record'), workflow.indexOf('- name: Change\n'))
    expect(record).not.toMatch(/^\s*retention-days:/m)
    expect(workflow.slice(workflow.indexOf('- name: Change\n'))).toContain('name: guren-change-${{ env.HEAD }}')
    expect(workflow).toContain('types: [opened, synchronize, reopened, edited]')
    expect(workflow).toContain("if: ${{ github.event.action != 'edited' || github.event.changes.base != null }}")
    expect(workflow).toContain('git fetch --no-tags origin "$BASE"')
    expect(workflow).toContain('name: guren-record-${{ env.HEAD }}')
  })

  test('should install a browser for each kind of browser spec the app has, and only then', () => {
    const workflow = reviewFileEntries().find((entry) => entry.path === '.github/workflows/change.yml')!.contents
    const install = workflow.indexOf('run: bun install --frozen-lockfile')
    const evidence = workflow.indexOf('bunx guren change:evidence')

    for (const [config, command] of [['playwright.browser.config.ts', 'run: bunx playwright install --with-deps chromium'], ['e2e.browser.config.ts', 'run: bunx e2e-web install chromium --with-deps']] as const) {
      const step = workflow.indexOf(command)
      expect([config, step > install && step < evidence]).toEqual([config, true])
      expect(workflow.slice(workflow.lastIndexOf('- name:', step), step)).toContain(`if: \${{ hashFiles('${config}') != '' }}`)
    }
  })

  test('should read the base record only from a push run on the default branch', () => {
    const workflow = reviewFileEntries().find((entry) => entry.path === '.github/workflows/change.yml')!.contents

    expect(workflow).toContain('actions: read')
    expect(workflow).toContain('pull-requests: read')
    expect(workflow).toContain('gh run list --workflow change.yml --event push --branch "$DEFAULT_BRANCH" --commit "$merge_base"')
    expect(workflow).toContain('gh run download "$run_id" --name "guren-record-$merge_base"')
    expect(workflow).toContain('args+=(--base-record "$RUNNER_TEMP/base-record/record.json")')
    expect(workflow).not.toMatch(/run: [^\n]*\$\{\{/)
  })

  test('should record every deploy, read the previous release from the runs\' records, and put no expression inside a script', () => {
    const workflow = reviewFileEntries().find((entry) => entry.path === '.github/workflows/deploy.yml')!.contents

    expect(workflow).toContain("run-name: Deploy ${{ inputs.environment || 'production' }}")
    expect(workflow).not.toContain('- name: Previous release')
    expect(workflow).toContain('fetch-depth: 0')
    expect(workflow).toContain('actions: read')
    expect(workflow).toContain('pull-requests: read')
    expect(workflow).toContain('bunx guren browser:doctor --landmarks-only --url "$RELEASE_URL" --json')
    const record = workflow.slice(workflow.indexOf('- name: Record the release'), workflow.indexOf('- name: Upload the release record'))
    expect(record).toContain('if: ${{ always() }}')
    expect(record).toContain('bunx guren release:record --environment "$RELEASE_ENVIRONMENT" --previous-from deploy.yml --deploy-outcome "$DEPLOY_OUTCOME" "${check[@]}" "${doctor[@]}" || status=$?')
    // A check that ran and wrote nothing reads unread in the record, never as a check that did not run.
    expect(record).toContain('if [ -n "$CHECK_OUTCOME" ] && [ "$CHECK_OUTCOME" != skipped ]; then check=(--check "$RUNNER_TEMP/release-check.json"); fi')
    expect(record).toContain('cat .guren/releases/release.md >> "$GITHUB_STEP_SUMMARY"')
    expect(workflow).toContain('name: guren-release-${{ env.RELEASE_ENVIRONMENT }}-${{ github.sha }}-${{ github.run_attempt }}')
    // The next deploy reads this record, so a failed upload is not passed over.
    expect(workflow.slice(workflow.indexOf('- name: Upload the release record'))).not.toContain('continue-on-error')
    expect(workflow).toContain("guren: replace this step with the application's deploy command")
    expect(workflow).not.toMatch(/run: [^\n]*\$\{\{/)
  })

  test('should run the release check before the deploy, so a refusal skips the deploy step', () => {
    const workflow = reviewFileEntries().find((entry) => entry.path === '.github/workflows/deploy.yml')!.contents
    const check = workflow.indexOf('- name: Check the release')
    const deploy = workflow.indexOf('- name: Deploy')

    expect(check).toBeGreaterThan(-1)
    expect(check).toBeLessThan(deploy)
    const step = workflow.slice(check, deploy)
    expect(step).toContain('run: bunx guren release:check --json > "$RUNNER_TEMP/release-check.json"')
    // A step that fails skips every later step without an `if`, the deploy among them; the record runs under always().
    expect(step).not.toContain('continue-on-error')
    expect(workflow.slice(deploy, workflow.indexOf('- name: Check the landmarks'))).not.toContain('if:')
  })

  test('should ask for each lane label the command offers to create', async () => {
    const template = reviewFileEntries().find((entry) => entry.path === '.github/pull_request_template.md')!.contents

    for (const label of REVIEW_LANE_LABELS) expect(template).toContain(label.name)
  })

  test('should name the label commands, and the duplicate gate only when there is one', () => {
    const plain = reviewNextSteps({ duplicateGate: false, reviewDoc: 'written' }).join('\n')

    for (const label of REVIEW_LANE_LABELS) expect(plain).toContain(`gh label create ${label.name} --color ${label.color}`)
    expect(plain).not.toContain('ci.yml')
    expect(reviewNextSteps({ duplicateGate: true, reviewDoc: 'written' })[0]).toContain('ci.yml appears to run')
  })

  test('should offer the decisions flag for the dev script, and leave it out once the script sets it', async () => {
    expect(reviewNextSteps({ duplicateGate: false, reviewDoc: 'written' }).at(-1)).toContain('add `GUREN_DECISIONS=1` to the `dev` script')
    expect(reviewNextSteps({ duplicateGate: false, reviewDoc: 'written', devSetsDecisions: true }).join('\n')).not.toContain('GUREN_DECISIONS')

    const app = await createApp()
    await writeFile(join(app, 'package.json'), JSON.stringify({ scripts: { dev: 'GUREN_MCP=1 GUREN_DECISIONS=1 bun run dev:server' } }), 'utf8')
    expect((await addReview({ cwd: app })).devSetsDecisions).toBe(true)
    expect((await addReview({ cwd: await createApp() })).devSetsDecisions).toBe(false)
  })

  test('should read the flag only where a command is prefixed by it', () => {
    expect(scriptSetsDecisions('bun run codegen && GUREN_MCP=1 GUREN_DECISIONS=1 bun run dev:server')).toBe(true)
    expect(scriptSetsDecisions('GUREN_DECISIONS=1 bun run dev:server')).toBe(true)
    expect(scriptSetsDecisions('echo GUREN_DECISIONS=1 && bun run dev:server')).toBe(false)
    expect(scriptSetsDecisions('GUREN_MCP=1 bun run dev:server --env GUREN_DECISIONS=1')).toBe(false)
    expect(scriptSetsDecisions('GUREN_DECISIONS=0 bun run dev:server')).toBe(false)
  })

  test('should be registered, and refused to a plan', () => {
    expect(Object.keys((builtinSubCommands.add as { subCommands: Record<string, unknown> }).subCommands)).toContain('review')
    expect(PLAN_COMMAND_CLASSES['add review']).toBe('deploy')
  })
})
