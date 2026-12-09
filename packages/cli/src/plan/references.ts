/**
 * Every place a plan element names another by id (RFC 0030 §1), as one table.
 * The §2 reference checks, the §5 task derivation and a revision's
 * dangling-name rule all read it: a path one of the three knows and the others
 * do not is how a revision passes a plan the checks then reject.
 * `plan-references.test.ts` holds the table to the schema's id-typed fields.
 * A flow's step ids and edge ends are that flow's own namespace, not references.
 */

import {
  listPlanElementEntries,
  type PlanDraft,
  type PlanElementRef,
  type PlanElementSection,
} from './schema'

type Holder = Record<string, unknown>

/** Where each owner sits in the document, as the drift test spells a path. */
export const PLAN_REFERENCE_OWNER_PATHS = {
  questions: 'questions[]',
  models: 'models[]',
  columns: 'models[].columns[]',
  actions: 'controllers[].actions[]',
  routes: 'routes[]',
  views: 'views[]',
  resources: 'resources[]',
  policies: 'policies[]',
  sideEffects: 'sideEffects[]',
  navigation: 'navigation[]',
  flows: 'flows[]',
  tasks: 'tasks[]',
  acceptance: 'tasks[].acceptance[]',
} satisfies Partial<Record<PlanElementSection, string>>

export type PlanReferenceOwner = keyof typeof PLAN_REFERENCE_OWNER_PATHS

export type PlanReferenceField =
  | 'question.affects'
  | 'model.relationship'
  | 'column.references'
  | 'action.params'
  | 'action.query'
  | 'action.body'
  | 'action.policy'
  | 'action.view'
  | 'action.resource'
  | 'flow.node'
  | 'route.action'
  | 'route.bind'
  | 'view.propResource'
  | 'view.actionRoute'
  | 'view.formValidator'
  | 'view.formSubmitsTo'
  | 'resource.model'
  | 'policy.model'
  | 'sideEffect.triggeredBy'
  | 'navigation.policy'
  | 'task.covers'
  | 'acceptance.route'
  | 'acceptance.command'
  | 'acceptance.inertia'
  | 'acceptance.sideEffects'
  | 'acceptance.seed'

interface PlanReferenceDefinition {
  field: PlanReferenceField
  owner: PlanReferenceOwner
  /** From the owner to the id, as {@link reach} walks it. */
  path: string
  /** The sections the target may be in; `null` where the reference may name any element. */
  expected: readonly PlanElementSection[] | null
  /**
   * How the reference reads in a message. `site` is the object holding the id, which
   * for `bind[].model` is the binding rather than the route.
   */
  label: (site: Holder, owner: Holder) => string
  /** The same reference as a Japanese noun phrase, for the plan page in `ja`. */
  labelJa: (site: Holder, owner: Holder) => string
}

export interface PlanReference {
  from: PlanElementRef
  /** The id named, which need not be declared. */
  to: string
  expected: readonly PlanElementSection[] | null
  label: string
  labelJa: string
  field: PlanReferenceField
}

const definition = (
  field: PlanReferenceField,
  owner: PlanReferenceOwner,
  path: string,
  expected: PlanElementSection | readonly PlanElementSection[] | null,
  label: PlanReferenceDefinition['label'] | string,
  labelJa: PlanReferenceDefinition['labelJa'] | string,
): PlanReferenceDefinition => ({
  field,
  owner,
  path,
  expected: expected === null || Array.isArray(expected) ? expected : [expected as PlanElementSection],
  label: typeof label === 'string' ? () => label : label,
  labelJa: typeof labelJa === 'string' ? () => labelJa : labelJa,
})

/**
 * Every reference path, with the section its target belongs to. Order is the order a
 * reader sees an owner's references in, which is what puts the §2 findings of one
 * element in the order the page lists them.
 */
export const PLAN_REFERENCES: ReadonlyArray<PlanReferenceDefinition> = [
  definition('question.affects', 'questions', 'affects[]', null, 'The question affects', '質問の影響先'),
  definition('model.relationship', 'models', 'relationships[].target', 'models', (site) => `Relationship "${site.name}"`, (site) => `リレーション「${site.name}」の対象`),
  definition('column.references', 'columns', 'references.model', 'models', (_site, owner) => `The foreign key on "${owner.name}"`, (_site, owner) => `「${owner.name}」の外部キーの参照先`),
  definition('action.params', 'actions', 'params', 'validators', 'The params validator', 'params のバリデーター'),
  definition('action.query', 'actions', 'query', 'validators', 'The query validator', 'query のバリデーター'),
  definition('action.body', 'actions', 'body', 'validators', 'The body validator', 'body のバリデーター'),
  definition('action.policy', 'actions', 'authorization.policy.id', 'policies', 'The policy', 'ポリシー'),
  definition('action.view', 'actions', 'response.view', 'views', 'The response page', 'レスポンスのページ'),
  definition('action.resource', 'actions', 'response.resource', 'resources', 'The response resource', 'レスポンスの Resource'),
  definition('flow.node', 'flows', 'nodes[].element', null, (site) => `Flow step "${site.label}"`, (site) => `フローのステップ「${site.label}」`),
  definition('route.action', 'routes', 'action', 'actions', 'The route action', 'ルートのアクション'),
  definition('route.bind', 'routes', 'bind[].model', 'models', (site) => `The binding for ":${site.param}"`, (site) => `「:${site.param}」のバインディング先`),
  definition('view.propResource', 'views', 'props[].resource', 'resources', (site) => `The resource of prop "${site.name}"`, (site) => `prop「${site.name}」の Resource`),
  definition('view.actionRoute', 'views', 'actions[].route', 'routes', (site) => `The route of action "${site.label}"`, (site) => `アクション「${site.label}」のルート`),
  definition('view.formValidator', 'views', 'form.validator', 'validators', 'The form validator', 'フォームのバリデーター'),
  definition('view.formSubmitsTo', 'views', 'form.submitsTo', 'routes', 'The form target', 'フォームの送信先'),
  definition('resource.model', 'resources', 'model', 'models', 'The resource model', 'Resource のモデル'),
  definition('policy.model', 'policies', 'model', 'models', 'The policy model', 'ポリシーのモデル'),
  definition('sideEffect.triggeredBy', 'sideEffects', 'triggeredBy[]', ['actions', 'sideEffects'], (_site, owner) => `The trigger of "${owner.name}"`, (_site, owner) => `「${owner.name}」のきっかけ`),
  definition('navigation.policy', 'navigation', 'can.policy', 'policies', (_site, owner) => `The policy of the entry for "${owner.route}"`, (_site, owner) => `「${owner.route}」のエントリのポリシー`),
  definition('task.covers', 'tasks', 'covers[]', null, 'The task covers', 'タスクの対象'),
  definition('acceptance.route', 'acceptance', 'route', 'routes', 'The behaviour route', '振る舞いのルート'),
  definition('acceptance.command', 'acceptance', 'command', 'commands', 'The behaviour command', '振る舞いのコマンド'),
  definition('acceptance.inertia', 'acceptance', 'expect.inertia', 'views', 'The expected page', '期待するページ'),
  definition('acceptance.sideEffects', 'acceptance', 'expect.sideEffects[].element', 'sideEffects', 'The expected side effect', '期待する副作用'),
  definition('acceptance.seed', 'acceptance', 'seed[].model', 'models', (site) => `The model of seeded row "${site.as}"`, (site) => `準備する行「${site.as}」のモデル`),
]

const BY_OWNER = new Map<PlanElementSection, PlanReferenceDefinition[]>()
for (const entry of PLAN_REFERENCES) {
  const bucket = BY_OWNER.get(entry.owner)
  if (bucket) bucket.push(entry)
  else BY_OWNER.set(entry.owner, [entry])
}

/** Every id one element names another by, in document order. */
export function listPlanReferences(plan: PlanDraft): PlanReference[] {
  const references: PlanReference[] = []
  for (const { id, section, element } of listPlanElementEntries(plan)) {
    for (const entry of BY_OWNER.get(section) ?? []) {
      for (const { value, site } of reach(element, entry.path)) {
        if (typeof value !== 'string') continue
        references.push({
          from: { id, section },
          to: value,
          expected: entry.expected,
          label: entry.label(site, element),
          labelJa: entry.labelJa(site, element),
          field: entry.field,
        })
      }
    }
  }
  return references
}

/** Every value a path reaches, with the object the last segment was read from. */
function reach(root: Holder, path: string): Array<{ value: unknown; site: Holder }> {
  let found = [{ value: root as unknown, site: root }]
  for (const segment of path.split('.')) {
    const many = segment.endsWith('[]')
    const key = many ? segment.slice(0, -2) : segment
    found = found.flatMap(({ value }) => {
      if (value === null || typeof value !== 'object') return []
      const site = value as Holder
      const member = site[key]
      if (member === undefined) return []
      return many ? (member as unknown[]).map((item) => ({ value: item, site })) : [{ value: member, site }]
    })
  }
  return found
}
