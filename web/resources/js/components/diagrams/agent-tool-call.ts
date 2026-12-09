import { docPaths } from '../../../../config/site.js'
import type { Actor, SequenceDiagram, SequenceStep } from './StepSequence.js'

const AGENT: Actor = { label: { en: 'Agent', ja: 'エージェント' } }
const ENDPOINT: Actor = { label: { en: 'MCP endpoint', ja: 'MCP エンドポイント' }, tone: 'accent' }
const APP: Actor = { label: { en: 'Application', ja: 'アプリケーション' }, tone: 'ok' }

const CALL: SequenceStep = {
  actor: AGENT,
  label: 'tools/call posts.store',
  note: { en: 'bearer token', ja: 'bearer トークン' },
  text: {
    en: 'The agent calls a tool on /mcp. The endpoint verifies the bearer token and turns it into a principal, or answers 401.',
    ja: 'エージェントが /mcp のツールを呼び出します。エンドポイントは bearer トークンを検証してプリンシパルに変えます。検証できなければ 401 を返します。',
  },
  fallback: 'Call[',
}

const GATES: SequenceStep[] = [
  {
    actor: ENDPOINT,
    label: { en: 'Scope gate', ja: 'スコープの確認' },
    note: { en: 'granted to this principal?', ja: 'このプリンシパルに許可済みか' },
    text: {
      en: "The principal's scopes must grant the tool. tools/list already hid tools outside them, so this catches a call made by name.",
      ja: 'プリンシパルのスコープがこのツールを許可している必要があります。tools/list の時点で範囲外のツールは隠れているので、ここで止まるのは名前を指定した呼び出しです。',
    },
    link: { href: docPaths('guides', 'agent-tool-governance'), label: { en: 'Read the governance guide', ja: 'ガバナンスのガイドを読む' } },
    fallback: 'Scope[',
  },
  {
    actor: ENDPOINT,
    label: { en: 'Rate limit', ja: 'レート制限' },
    note: { en: 'per principal', ja: 'プリンシパルごと' },
    text: {
      en: 'The rate limiter counts calls per principal, with a tighter budget for tools that write.',
      ja: 'レート制限がプリンシパルごとに呼び出しを数えます。書き込むツールには、より厳しい上限がかかります。',
    },
    fallback: 'Limit[',
  },
  {
    actor: ENDPOINT,
    label: { en: 'Confirmation and approval', ja: '確認と承認' },
    note: { en: 'only for tools that ask', ja: '要求するツールだけ' },
    text: {
      en: 'A confirm tool waits for the person in the client to confirm, and an approval: required tool waits for an approver in the app. Other tools pass straight through.',
      ja: 'confirm のツールはクライアントにいる人の確認を、approval: required のツールはアプリの承認者の承認を待ちます。それ以外のツールはそのまま通ります。',
    },
    fallback: 'Gate[',
  },
]

const DISPATCH: SequenceStep[] = [
  {
    actor: APP,
    label: 'POST /posts',
    note: { en: 'the same route a browser uses', ja: 'ブラウザーと同じルート' },
    text: {
      en: "The call becomes an HTTP request to the tool's route, carrying the principal. Route middleware, the policy, the contract's validation and the controller run exactly as they do for a browser.",
      ja: '呼び出しは、プリンシパルを載せたツールのルートへの HTTP リクエストになります。ルートのミドルウェア、Policy、契約のバリデーション、コントローラーが、ブラウザーからのリクエストと同じように実行されます。',
    },
    link: { href: docPaths('guides', 'route-contracts'), label: { en: 'Read the route contracts guide', ja: 'ルート契約のガイドを読む' } },
    fallback: 'Dispatch[',
  },
  {
    actor: APP,
    label: { en: 'Result and audit', ja: '結果と監査' },
    note: { en: 'arguments redacted', ja: '引数は伏せて記録' },
    text: {
      en: "The response is mapped to the tool result. The call is recorded in the audit trail with the tool's redact fields hidden.",
      ja: 'レスポンスはツールの結果に変換されます。呼び出しは、ツールの redact に指定した項目を伏せたうえで監査ログに記録されます。',
    },
    fallback: 'Audit[',
  },
]

export const AGENT_TOOL_CALL: SequenceDiagram = {
  intro: {
    en: 'Follow one tool call from the agent through the endpoint to your controller.',
    ja: 'エージェントのツール呼び出しが、エンドポイントを通ってコントローラーに届くまでをたどれます。',
  },
  scenarios: [{ id: 'call', label: { en: 'A tool call', ja: 'ツールの呼び出し' }, steps: [CALL, ...GATES, ...DISPATCH] }],
  intervalMs: 1600,
}
