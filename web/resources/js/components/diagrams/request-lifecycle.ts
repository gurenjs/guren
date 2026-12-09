import { docPaths } from '../../../../config/site.js'
import type { Actor, SequenceDiagram, SequenceStep } from './StepSequence.js'

const BROWSER: Actor = { label: { en: 'Browser', ja: 'ブラウザー' } }
const MIDDLEWARE: Actor = { label: { en: 'Middleware', ja: 'ミドルウェア' }, tone: 'accent' }
const ROUTER: Actor = { label: { en: 'Router', ja: 'ルーター' }, tone: 'accent' }
const CONTROLLER: Actor = { label: { en: 'Controller', ja: 'コントローラー' }, tone: 'ok' }

const SERVER_SIDE: SequenceStep[] = [
  {
    actor: MIDDLEWARE,
    label: { en: 'Global middleware', ja: 'グローバルミドルウェア' },
    note: { en: 'runs for every route', ja: 'すべてのルートで実行' },
    text: {
      en: 'Hono receives the request and runs the global middleware first: the session is loaded, and CSRF is checked on methods that change data.',
      ja: 'Hono がリクエストを受け取り、まずグローバルミドルウェアを実行します。セッションを読み込み、データを変更するメソッドなら CSRF を検証します。',
    },
    link: { href: docPaths('guides', 'middleware'), label: { en: 'Read the middleware guide', ja: 'ミドルウェアのガイドを読む' } },
    fallback: 'Global[',
  },
  {
    actor: ROUTER,
    label: '[PostController, index]',
    note: { en: 'route matched', ja: 'ルートが一致' },
    text: {
      en: "The router finds the matching route, runs that route's own middleware such as auth, and turns bound parameters into model instances.",
      ja: 'ルーターが一致するルートを見つけ、auth などそのルートのミドルウェアを実行し、バインドしたパラメーターをモデルのインスタンスに変えます。',
    },
    link: { anchor: { en: 'routing', ja: 'ルーティング' } },
    fallback: 'Route[',
  },
  {
    actor: CONTROLLER,
    label: 'Post.paginate()',
    note: { en: 'reads through models', ja: 'モデル経由で読む' },
    text: {
      en: 'The controller is created with its injected services, and the action reads the database through models.',
      ja: '注入するサービスを受け取ってコントローラーが作られ、アクションがモデルを通してデータベースを読みます。',
    },
    link: { anchor: { en: 'controllers', ja: 'コントローラー' } },
    fallback: 'Ctrl[',
  },
]

const FIRST_VISIT: SequenceStep[] = [
  {
    actor: BROWSER,
    label: 'GET /posts',
    note: { en: 'a full page load', ja: 'ページ全体の読み込み' },
    text: {
      en: 'The browser asks for the page: a typed URL, a bookmark, or a reload.',
      ja: 'ブラウザーがページを要求します。URL の入力、ブックマーク、再読み込みのどれでもこの流れです。',
    },
    fallback: 'Hono[',
  },
  ...SERVER_SIDE,
  {
    actor: CONTROLLER,
    label: 'this.inertia()',
    note: { en: 'HTML with the page object', ja: 'ページオブジェクト入りの HTML' },
    text: {
      en: 'this.inertia() names the page and its props. On a first visit the response is a full HTML document that carries them in a script element.',
      ja: 'this.inertia() に表示するページと props を渡します。最初の訪問では、それを script 要素に入れた HTML 全体をレスポンスとして返します。',
    },
    link: { anchor: { en: 'inertiajs-and-views', ja: 'inertiajs-とビュー' } },
    fallback: 'Inertia[',
  },
  {
    actor: BROWSER,
    label: { en: 'Hydrate', ja: 'ハイドレート' },
    note: { en: 'React takes over', ja: 'React が引き継ぐ' },
    text: {
      en: 'The client bundle reads the page object and hydrates React, and the page becomes interactive.',
      ja: 'クライアントのバンドルがページオブジェクトを読んで React をハイドレートし、ページが操作できるようになります。',
    },
    fallback: 'Client[',
  },
]

const INERTIA_VISIT: SequenceStep[] = [
  {
    actor: BROWSER,
    label: 'GET /posts/2',
    note: { en: 'X-Inertia: true', ja: 'X-Inertia: true' },
    text: {
      en: 'A <Link> click sends the visit with an X-Inertia header instead of reloading the document.',
      ja: '<Link> をクリックすると、ドキュメントを読み込み直す代わりに、X-Inertia ヘッダー付きでリクエストを送ります。',
    },
    fallback: 'Hono[',
  },
  ...SERVER_SIDE,
  {
    actor: CONTROLLER,
    label: 'this.inertia()',
    note: { en: 'the page object as JSON', ja: 'ページオブジェクトを JSON で' },
    text: {
      en: 'The same action runs. Because of the header, this.inertia() answers with the page object as JSON and no HTML.',
      ja: '同じアクションが実行されます。ヘッダーが付いているので、this.inertia() は HTML ではなく、ページオブジェクトを JSON で返します。',
    },
    link: { anchor: { en: 'inertiajs-and-views', ja: 'inertiajs-とビュー' } },
    fallback: 'Inertia[',
  },
  {
    actor: BROWSER,
    label: { en: 'Swap the page', ja: 'ページを差し替え' },
    note: { en: 'no full reload', ja: '全体は読み込み直さない' },
    text: {
      en: 'The client swaps in the new page component with its props. The rest of the document stays as it was.',
      ja: 'クライアントが新しいページコンポーネントと props に差し替えます。ドキュメントのほかの部分はそのまま残ります。',
    },
    fallback: 'Client[',
  },
]

export const REQUEST_LIFECYCLE: SequenceDiagram = {
  intro: {
    en: 'Pick the kind of visit and follow one request from the browser to the response.',
    ja: '訪問のしかたを選ぶと、ブラウザーからレスポンスまで、1 つのリクエストの流れをたどれます。',
  },
  scenarios: [
    { id: 'first-visit', label: { en: 'First visit', ja: '最初の訪問' }, steps: FIRST_VISIT },
    { id: 'inertia-visit', label: { en: 'Link click', ja: 'リンクのクリック' }, steps: INERTIA_VISIT },
  ],
  intervalMs: 1600,
}
