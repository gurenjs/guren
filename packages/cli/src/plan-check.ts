/**
 * `guren check --plan` (RFC 0030 §8): approved plans with `drifted` elements, a command the
 * allowlist refuses or view labels in another language than the app's default locale, and two
 * open plans that change the same application target. Advisory
 * throughout, so it never sets an exit code, and it runs only under `--plan`: judging a plan
 * imports `db/schema.ts` and every validator file, which plain `check` never does. An app with
 * no plan file reads nothing else.
 */

import type { Dirent } from 'node:fs'
import { readdir, realpath } from 'node:fs/promises'
import { join, posix, resolve, sep } from 'node:path'

import type { CheckResult } from './check-result'
import { CliError } from './cli-error'
import { relativeUnreadableDirs, toPosixRelative } from './discovery'
import type { PlanAppState } from './plan/app-state'
import type { PlanAppTarget } from './plan/app-targets'
import { isPlanRevisionsDirName, planSlug, type planSiblingPath } from './plan/beside'
import type { OpenPlan } from './plan/open-plan'
import type { Plan } from './plan/schema'

/** Where plans are found: `docs/plans/**` (the §9 layout and `<slug>.plan.json`) and the app root's own `*.plan.json`. */
export const PLAN_DIR = 'docs/plans'

const PLAN_RECORDS: ReadonlyArray<Parameters<typeof planSiblingPath>[1]> = ['approvals', 'decisions', 'proposal']

/** A plan file by name; the records beside one (`approvals.json`, `<slug>.decisions.json`) never match. */
export function isPlanFileName(name: string): boolean {
  return name === 'plan.json' || name.endsWith('.plan.json')
}

/** Whether a change to this app-relative POSIX path can move a finding: a plan, a record beside one, or anything under `docs/plans/`. */
export function isPlanInput(file: string): boolean {
  if (file.startsWith(`${PLAN_DIR}/`)) return true
  const name = posix.basename(file)
  return isPlanFileName(name) || PLAN_RECORDS.some((record) => name.endsWith(`.${record}.json`))
}

export interface PlanDiscovery {
  /** Absolute paths, sorted. */
  files: string[]
  /** Directories that exist and would not list, with why; a plan in one is not checked. */
  unreadable: Array<{ dir: string; reason: string }>
  /**
   * Each `planSlug()` two or more of `files` share, with those files (absolute, sorted). They share
   * `.guren/plans/<slug>.state.json`, `docs/plans/<slug>.md`, the saved review and the Dev Center page.
   */
  sharedSlugs: Map<string, string[]>
}

/** A revisions directory (`revisions/`, `<slug>.revisions/`) is skipped: it holds a plan's revision records (§9), not plans. */
export async function discoverPlanFiles(appRoot: string): Promise<PlanDiscovery> {
  const discovery: PlanDiscovery = { files: [], unreadable: [], sharedSlugs: new Map() }
  const entries = async (dir: string): Promise<Dirent[]> => {
    try {
      return await readdir(dir, { withFileTypes: true })
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ENOTDIR') discovery.unreadable.push({ dir, reason: (error as Error).message })
      return []
    }
  }
  // A bare `plan.json` at the root would take the app directory's name as its slug.
  for (const entry of await entries(appRoot)) {
    if (entry.isFile() && entry.name !== 'plan.json' && isPlanFileName(entry.name)) discovery.files.push(join(appRoot, entry.name))
  }
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await entries(dir)) {
      if (entry.isDirectory()) {
        if (!isPlanRevisionsDirName(entry.name)) await walk(join(dir, entry.name))
      } else if (entry.isFile() && isPlanFileName(entry.name)) {
        discovery.files.push(join(dir, entry.name))
      }
    }
  }
  await walk(join(appRoot, PLAN_DIR))
  discovery.files.sort()
  const bySlug = new Map<string, string[]>()
  for (const file of discovery.files) bySlug.set(planSlug(file), [...(bySlug.get(planSlug(file)) ?? []), file])
  for (const [slug, files] of bySlug) if (files.length > 1) discovery.sharedSlugs.set(slug, files)
  return discovery
}

async function canonicalPath(path: string): Promise<string> {
  return realpath(path).catch(() => resolve(path))
}

export interface PlansSharingSlug {
  /** The discovered plans other than `planPath` whose slug is its own, app-relative. */
  others: string[]
  /** Directories discovery could not list, app-relative: a plan of the same slug may sit in one. */
  unreadable: Array<{ dir: string; reason: string }>
}

/** A plan outside the discovered places still shares a state file with a discovered plan of its slug. */
export async function plansSharingSlug(appRoot: string, planPath: string): Promise<PlansSharingSlug> {
  const slug = planSlug(planPath)
  const discovery = await discoverPlanFiles(appRoot)
  const unreadable = relativeUnreadableDirs(appRoot, discovery.unreadable)
  const candidates = discovery.files.filter((file) => planSlug(file) === slug)
  if (candidates.length === 0) return { others: [], unreadable }
  const own = await canonicalPath(planPath)
  const others: string[] = []
  for (const file of candidates) if ((await canonicalPath(file)) !== own) others.push(toPosixRelative(appRoot, file))
  return { others, unreadable }
}

/** Why a plan's slug-keyed files are not its own to write, or `undefined` once discovery read every place a plan could be and found no other. */
export function sharedSlugReason(planPath: string, sharing: PlansSharingSlug): string | undefined {
  const slug = planSlug(planPath)
  if (sharing.others.length > 0) return `${planPath} shares the slug "${slug}" with ${sharing.others.join(', ')}`
  if (sharing.unreadable.length > 0) {
    const dirs = sharing.unreadable.map(({ dir, reason }) => `${dir} (${reason})`).join(', ')
    return `no other plan named "${slug}" can be ruled out, since ${dirs} could not be listed`
  }
  return undefined
}

/** Refuses a plan whose state, closing document or test directory another discovered plan's would overwrite, or may. */
export async function refuseSharedPlanSlug(appRoot: string, planPath: string, consequence: string): Promise<void> {
  const reason = sharedSlugReason(planPath, await plansSharingSlug(appRoot, planPath))
  if (reason === undefined) return
  const slug = planSlug(planPath)
  throw new CliError(
    `${reason}, so ${consequence}: plans of one slug keep their step records in .guren/plans/${slug}.state.json and close into docs/plans/${slug}.md, and each run overwrites the other's. Rename all but one plan file (or its directory), or fix the directory permissions; guren check --plan lists every shared slug.`,
  )
}

async function loadModules() {
  const [openPlan, targets, status, appState, allowlist, appLocale] = await Promise.all([
    import('./plan/open-plan'),
    import('./plan/app-targets'),
    import('./plan-status'),
    import('./plan/app-state'),
    import('./plan/command-allowlist'),
    import('./app-locale'),
  ])
  return {
    readAppDefaultLocale: appLocale.readAppDefaultLocale,
    readOpenPlan: openPlan.readOpenPlan,
    listPlanAppTargets: targets.listPlanAppTargets,
    planStatusFile: status.planStatusFile,
    loadPlanAppState: appState.loadPlanAppState,
    refusedPlanCommands: allowlist.refusedPlanCommands,
  }
}

type Modules = Awaited<ReturnType<typeof loadModules>>

type ClaimKind = PlanAppTarget['kind'] | 'parent'

interface Claim {
  label: string
  id: string
  kind: ClaimKind
}

/** One SQL table per name whatever the root (validate.ts SHARED_SCHEMA), so tables and their columns are keyed app-wide. */
function rootOf(target: PlanAppTarget): string {
  return target.appSection === 'tables' || !target.perRoot ? '' : (target.module ?? '')
}

function inModule(root: string): string {
  return root ? ` (module ${root})` : ''
}

/**
 * The names a target occupies, by structured key. A rename occupies both of its names, a
 * column is keyed under its table, and a route also by its endpoint. A changed column or
 * action also claims its parent, which collides only with a plan renaming or dropping it; so
 * does a model's `alter` on its table. A class rename never moves the table, which stays `existing`.
 */
function claims(target: PlanAppTarget): Array<[string, Claim]> {
  if (target.kind === 'existing') return []
  const root = rootOf(target)
  const names = [...new Set([target.current, ...(target.previous === undefined ? [] : [target.previous])])]
  const own = (parts: string[], label: string): [string, Claim] => [JSON.stringify(parts), { label, id: target.id, kind: target.kind }]
  const parent = (parts: string[], label: string): [string, Claim] => [JSON.stringify(parts), { label, id: target.id, kind: 'parent' }]

  if (target.table) {
    const { lookup, current } = target.table
    return [
      ...names.map((name) => own(['tables', '', lookup, name], `column ${lookup}.${name}`)),
      ...[...new Set([lookup, current])].map((table) => parent(['tables', '', table], `table ${table}`)),
    ]
  }
  // A model's `alter` names its class, not its table: the columns carry the table-level change.
  const claim = target.appSection === 'tables' && target.kind === 'alter' ? parent : own
  const result = names.map((name) => claim([target.appSection, root, name], `${target.noun} ${name}${inModule(root)}`))
  if (target.endpoint) result.push(own(['endpoint', target.endpoint], `endpoint ${target.endpoint}`))
  if (target.appSection === 'actions') {
    const classes = new Set(names.map((name) => name.slice(0, name.lastIndexOf('.'))))
    if (target.renamedClass) classes.add(target.renamedClass.to)
    for (const className of classes) result.push(parent(['controllers', root, className], `controller class ${className}${inModule(root)}`))
  }
  return result
}

function collide(a: Claim, b: Claim): boolean {
  const moves = (claim: Claim): boolean => claim.kind === 'rename' || claim.kind === 'drop'
  if (a.kind === 'parent') return moves(b)
  if (b.kind === 'parent') return moves(a)
  return true
}

function claimsOf(m: Modules, plan: OpenPlan): Map<string, Claim[]> {
  const byKey = new Map<string, Claim[]>()
  for (const target of m.listPlanAppTargets(plan.plan)) {
    for (const [key, claim] of claims(target)) byKey.set(key, [...(byKey.get(key) ?? []), claim])
  }
  return byKey
}

const idsOf = (claims: readonly Claim[]): string => [...new Set(claims.map((claim) => claim.id))].join(', ')

function overlaps(m: Modules, plans: readonly OpenPlan[]): CheckResult[] {
  const claimed = plans.map((plan) => claimsOf(m, plan))
  const results: CheckResult[] = []
  for (let i = 0; i < plans.length; i += 1) {
    for (let j = i + 1; j < plans.length; j += 1) {
      const shared: string[] = []
      for (const [key, mine] of claimed[i]) {
        const theirs = claimed[j].get(key) ?? []
        const a = mine.filter((claim) => theirs.some((other) => collide(claim, other)))
        if (a.length === 0) continue
        const b = theirs.filter((claim) => mine.some((other) => collide(other, claim)))
        const label = [...a, ...b].find((claim) => claim.kind !== 'parent')?.label ?? a[0].label
        shared.push(`${label} (${idsOf(a)} / ${idsOf(b)})`)
      }
      if (shared.length === 0) continue
      const [first, second] = [plans[i].file, plans[j].file]
      results.push({
        key: `plan:overlap:${first}:${second}`,
        title: 'Open plans overlap',
        status: 'warn',
        message: `${first} and ${second} are both approved and open, and both change: ${shared.sort().join('; ')}.`,
        suggestion: 'Land or close one plan before implementing the other, or revise one so they stop changing the same element.',
        filePath: first,
        advisory: true,
      })
    }
  }
  return results
}

/** The views whose labels a browser spec looks for: a form field it shows, or an action. A dropped view is checked by none. */
export function labelledPlanViews(plan: Plan): string[] {
  return plan.views
    .filter((view) => view.change.kind !== 'drop')
    .filter((view) => view.actions.length > 0 || (view.form?.fields ?? []).some((field) => field.input !== 'hidden'))
    .map((view) => view.id)
}

/** Two tags name one language when their primary subtags agree, as `detectLocaleMiddleware` matches `ja-JP` to `ja`. */
function sameLanguage(a: string, b: string): boolean {
  const language = (tag: string): string => tag.trim().toLowerCase().split('-')[0]!
  return language(a) === language(b)
}

/**
 * RFC 0030 §1 and RFC 0036 §5: view labels are written in the app's default locale, which the browser
 * specs render in, while the rest of the prose follows the plan's `locale`. A plan in another language
 * may still carry correct labels, so this asks for a look rather than stating a defect.
 */
export function viewLabelLocaleResult(plan: OpenPlan, appLocale: string | undefined): CheckResult | undefined {
  if (appLocale === undefined || sameLanguage(plan.plan.locale, appLocale)) return undefined
  const views = labelledPlanViews(plan.plan)
  if (views.length === 0) return undefined
  return {
    key: `plan:locale:${plan.file}`,
    title: 'Plan view labels may not be in the default locale',
    status: 'warn',
    message: `${plan.file} is written in ${plan.plan.locale}, and the app's default locale is ${appLocale} (createApp({ i18n })). The browser specs look for the form field and action labels of ${views.join(', ')} on a page rendered in ${appLocale}, so those labels are written in ${appLocale} whatever the language of the rest of the plan.`,
    suggestion: `Check that those labels are in ${appLocale}; if they are not, correct them with guren plan:revise ${plan.file}.`,
    filePath: plan.file,
    advisory: true,
  }
}

export interface PlanCheckOptions {
  cwd: string
  routesFile?: string
}

export async function checkPlans(options: PlanCheckOptions): Promise<CheckResult[]> {
  const appRoot = options.cwd
  const discovery = await discoverPlanFiles(appRoot)
  const relative = (text: string): string => text.replaceAll(`${appRoot}${sep}`, '')
  const unreadable = (file: string, message: string, suggestion: string): CheckResult => ({
    key: `plan:unreadable:${file}`,
    title: 'Plan not read',
    status: 'warn',
    message: relative(message),
    suggestion,
    filePath: file,
    advisory: true,
  })
  const results = relativeUnreadableDirs(appRoot, discovery.unreadable).map(({ dir, reason }) =>
    unreadable(dir, `${dir === '.' ? 'The app root' : dir} could not be listed, so no plan in it was checked: ${reason}`, 'Fix the directory permissions.'),
  )
  if (discovery.files.length === 0) return results

  const m = await loadModules()
  const open: OpenPlan[] = []
  for (const path of discovery.files) {
    const file = toPosixRelative(appRoot, path)
    const classified = await m.readOpenPlan(appRoot, path)
    if (classified.kind === 'open') open.push(classified.plan)
    else if (classified.kind === 'unreadable') results.push(unreadable(file, `${file} was not checked: ${classified.reason}`, 'Fix the file so guren plan:status can read it.'))
    else if (classified.kind === 'baseline-removed') {
      results.push({
        key: `plan:baseline-removed:${file}`,
        title: 'Approved plan lost its baseline',
        status: 'warn',
        message: relative(classified.reason),
        suggestion: `Restore the baseline, or run guren plan:approve ${file} to approve the draft again.`,
        filePath: file,
        advisory: true,
      })
    }
  }

  for (const [slug, paths] of discovery.sharedSlugs) {
    const files = paths.map((path) => toPosixRelative(appRoot, path))
    results.push({
      key: `plan:slug:${slug}`,
      title: 'Plans share a slug',
      status: 'warn',
      message: `${files.join(', ')} are all named "${slug}", so they share .guren/plans/${slug}.state.json and docs/plans/${slug}.md: one's verification records and close overwrite the other's.`,
      suggestion: 'Rename all but one plan file (or its directory).',
      filePath: files[0],
      advisory: true,
    })
  }

  if (open.length === 0) return results
  // An approval that predates the allowlist never ran it, and plan:next refuses such a plan.
  for (const plan of open) {
    for (const { id, quoted, reason } of m.refusedPlanCommands(plan.plan.commands)) {
      results.push({
        key: `plan:command:${plan.file}:${id}`,
        title: 'Approved plan carries a refused command',
        status: 'warn',
        message: `${plan.file}: ${id} (${quoted}) is refused: ${reason}. plan:next hands out no step of this plan while it stays.`,
        suggestion: `Replace or remove the command, then run guren plan:approve ${plan.file} again.`,
        filePath: plan.file,
        advisory: true,
      })
    }
  }
  const appLocale = await m.readAppDefaultLocale(appRoot)
  for (const plan of open) {
    const result = viewLabelLocaleResult(plan, appLocale)
    if (result) results.push(result)
  }
  let app: Promise<PlanAppState> | undefined
  const loadApp = (): Promise<PlanAppState> => (app ??= m.loadPlanAppState(appRoot, { detail: true, routesFile: options.routesFile }))
  for (const plan of open) {
    let drifted: string[]
    try {
      const report = await m.planStatusFile(plan.path, { app: loadApp, appRoot, read: { path: plan.path, plan: plan.plan } })
      drifted = report.elements.filter((element) => element.state === 'drifted').map((element) => element.id)
    } catch (error) {
      results.push(unreadable(plan.file, `${plan.file} was not judged: ${(error as Error).message}`, `Run guren plan:status ${plan.file} to see the failure.`))
      continue
    }
    if (drifted.length === 0) continue
    results.push({
      key: `plan:drifted:${plan.file}`,
      title: 'Approved plan drifted',
      status: 'warn',
      message: `${plan.file} has ${drifted.length} drifted element(s): ${drifted.join(', ')}.`,
      suggestion: `Run guren plan:status ${plan.file} for what differs, then fix the code or revise the plan.`,
      filePath: plan.file,
      advisory: true,
    })
  }
  results.push(...overlaps(m, open))
  return results
}
