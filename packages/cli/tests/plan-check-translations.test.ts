import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { laneForecastCheck, withoutBehaviourCheck } from '../src/plan-render'
import { laneForecastReasonJa, planLaneForecast } from '../src/plan/lane-forecast'
import { PlanDraftSchema } from '../src/plan/schema'
import { validatePlan, withoutTranslations, type PlanCheckResult } from '../src/plan/validate'
import { loadCommentsPlan, planAppState } from './plan-fixture'

const validateSource = readFileSync(join(import.meta.dir, '../src/plan/validate.ts'), 'utf8')

/** Each `finding(…)` call in the validator, with its arguments, read by balancing parentheses. */
function findingCalls(source: string): Array<{ line: number; call: string }> {
  const calls: Array<{ line: number; call: string }> = []
  for (const match of source.matchAll(/(?<!function )\bfinding\(/g)) {
    let depth = 0
    let end = match.index + 'finding'.length
    for (; end < source.length; end += 1) {
      if (source[end] === '(') depth += 1
      else if (source[end] === ')' && --depth === 0) break
    }
    calls.push({ line: source.slice(0, match.index).split('\n').length, call: source.slice(match.index, end + 1) })
  }
  return calls
}

/** A plan that fails and warns in several ways against an application that has none of it. */
function failingPlan() {
  const document = loadCommentsPlan() as Record<string, any>
  document.commands = [
    { id: 'command.migrate', command: 'bun run db:migrate', reason: 'r' },
    { id: 'command.model', command: 'guren make:model Comment', reason: 'r' },
  ]
  return PlanDraftSchema.parse(document)
}

describe('the Japanese of the plan checks', () => {
  test('should be given at every finding the validator builds', () => {
    const calls = findingCalls(validateSource)

    expect(calls.length).toBeGreaterThan(20)
    // A `fail(…)` helper passes its own Japanese argument through.
    expect(calls.filter(({ call }) => !/\bja\b/.test(call)).map(({ line }) => line)).toEqual([])
  })

  test('should name every check key the validator emits', () => {
    const titles = validateSource.slice(validateSource.indexOf('const TITLES_JA'))
    const block = titles.slice(0, titles.indexOf('\n}\n'))
    const keys = [...new Set([...validateSource.matchAll(/'(plan:[a-z-]+)'/g)].map((match) => match[1]!))]

    expect(keys.filter((key) => !block.includes(`'${key}':`))).toEqual([])
  })

  test('should give each finding a title, a message and, where the English has one, a suggestion', () => {
    const results = validatePlan(failingPlan(), planAppState({ models: [], tables: [], actions: [] }))
    const shown = results.filter((result) => result.status !== 'pass')

    expect(shown.length).toBeGreaterThan(3)
    for (const result of shown) {
      const ja = result.translations?.ja
      expect(ja?.title).toBeTruthy()
      expect(ja?.message).toBeTruthy()
      expect(ja?.message).not.toBe(result.message)
      expect(Boolean(ja?.suggestion)).toBe(Boolean(result.suggestion))
    }
  })

  test('should put the route the warning is about in the sentence', () => {
    const results = validatePlan(failingPlan(), planAppState())
    const authorization = results.find((result) => result.key === 'plan:route-authorization')!

    expect(authorization.translations?.ja).toEqual({
      title: 'ルートの認可',
      message: '「comments.store」はデータを変更し、認証も必要ですが、ポリシーも認可のミドルウェアも指定していません。',
      suggestion:
        '認証は呼び出し元が誰かを確かめるだけで、その操作をしてよいかまでは判断しません。サインインしていれば誰でもよい操作なら、アクションの authorization に "anyUser": true を書きます。',
    })
  })

  test('should give the two advisories plan:render pins a Japanese text too', () => {
    const plan = PlanDraftSchema.parse(loadCommentsPlan())

    for (const advisory of [laneForecastCheck(plan), withoutBehaviourCheck(failingPlan())]) {
      expect(advisory?.translations?.ja?.title).toBeTruthy()
      expect(advisory?.translations?.ja?.message).toBeTruthy()
    }
  })

  test('should have a Japanese reason for every reason the lane forecast gives', () => {
    const document = loadCommentsPlan() as Record<string, any>
    const post = document.models.find((model: { id: string }) => model.id === 'model.post')
    post.columns.push(
      { id: 'column.post.summary', change: { kind: 'add' }, name: 'summary', type: 'text', nullable: true, unique: false, index: false },
      { id: 'column.post.legacy', change: { kind: 'drop', reason: 'unused' }, name: 'legacy', type: 'text', nullable: true, unique: false, index: false },
    )
    document.policies[0].change = { kind: 'drop', reason: 'comments go public' }
    document.commands = [{ id: 'command.migrate', command: 'bun run db:migrate', reason: 'r' }]
    const entries = planLaneForecast(PlanDraftSchema.parse(document))

    expect(new Set(entries.map((entry) => entry.reason)).size).toBeGreaterThan(4)
    for (const entry of entries) {
      const ja = laneForecastReasonJa(entry.reason)
      expect(ja?.trim()).toBeTruthy()
      expect(ja).not.toBe(entry.reason)
    }
  })
})

describe('withoutTranslations', () => {
  test('should leave the English fields as they were and drop the translations alone', () => {
    const result: PlanCheckResult = {
      key: 'plan:inflection',
      title: 'Plan naming',
      status: 'warn',
      message: 'm',
      suggestion: 's',
      elementId: 'model.post',
      section: 'models',
      translations: { ja: { title: 'プランの命名', message: 'メッセージ' } },
    }

    expect(withoutTranslations(result)).toEqual({
      key: 'plan:inflection',
      title: 'Plan naming',
      status: 'warn',
      message: 'm',
      suggestion: 's',
      elementId: 'model.post',
      section: 'models',
    })
    expect(Object.keys(withoutTranslations(result))).not.toContain('translations')
  })
})
