import { docPaths } from '../../../../config/site.js'
import type { Actor, SequenceDiagram, SequenceStep } from './StepSequence.js'

const BROWSER: Actor = { label: { en: 'Browser', ja: 'ブラウザー' } }
const MIDDLEWARE: Actor = { label: { en: 'Middleware', ja: 'ミドルウェア' }, tone: 'accent' }
const GUARD: Actor = { label: { en: 'Session guard', ja: 'セッションガード' }, tone: 'accent' }
const CONTROLLER: Actor = { label: { en: 'LoginController', ja: 'LoginController' }, tone: 'ok' }

const ATTEMPT: SequenceStep[] = [
  {
    actor: BROWSER,
    label: 'GET /login',
    note: { en: 'guests only', ja: 'ゲスト専用' },
    text: {
      en: 'The sign-in page is a guest-only route, so a signed-in user is sent to /dashboard instead. The response also sets the XSRF-TOKEN cookie the form sends back.',
      ja: 'サインインのページはゲスト専用のルートなので、サインイン済みのユーザーは /dashboard に送られます。レスポンスは、フォームが送り返す XSRF-TOKEN クッキーも設定します。',
    },
    fallback: 'Show[',
  },
  {
    actor: BROWSER,
    label: 'POST /login',
    note: { en: 'email and password', ja: 'メールアドレスとパスワード' },
    text: {
      en: 'The form posts the email and password, with the CSRF token taken from the cookie.',
      ja: 'フォームがメールアドレスとパスワードを送ります。クッキーから取った CSRF トークンも一緒に送られます。',
    },
    fallback: 'Post[',
  },
  {
    actor: MIDDLEWARE,
    label: 'throttleLogin, LoginSchema',
    note: { en: 'checked before the controller', ja: 'コントローラーより前に検証' },
    text: {
      en: 'CSRF is verified, throttleLogin counts attempts per IP address and email, and the route contract validates the body against LoginSchema.',
      ja: 'CSRF を検証し、throttleLogin が IP アドレスとメールアドレスごとに試行回数を数え、ルートの契約が本文を LoginSchema で検証します。',
    },
    link: { href: docPaths('guides', 'rate-limiting'), label: { en: 'Read the rate limiting guide', ja: 'レート制限のガイドを読む' } },
    fallback: 'Mw[',
  },
  {
    actor: GUARD,
    label: 'auth.attempt()',
    note: { en: 'look up, then verify', ja: '検索してから照合' },
    text: {
      en: 'The user provider looks the account up by email, and the hasher checks the password against the stored hash. An unknown email costs the same time as a wrong password.',
      ja: 'ユーザープロバイダーがメールアドレスでアカウントを探し、ハッシャーが保存済みのハッシュとパスワードを照合します。存在しないメールアドレスでも、パスワード違いと同じだけ時間がかかります。',
    },
    fallback: 'Attempt[',
  },
]

const SUCCESS: SequenceStep[] = [
  {
    actor: GUARD,
    label: 'login()',
    note: { en: 'new session ID', ja: 'セッション ID を付け替え' },
    text: {
      en: "The session ID is rotated so a session opened before sign-in cannot be reused. The session then stores the user's id and a fingerprint of the current password hash.",
      ja: 'サインイン前のセッションを使い回されないように、セッション ID を付け替えます。そのあとセッションに、ユーザーの id と、今のパスワードハッシュのフィンガープリントを保存します。',
    },
    link: { href: docPaths('guides', 'sessions'), label: { en: 'Read the sessions guide', ja: 'セッションのガイドを読む' } },
    fallback: 'Login[',
  },
  {
    actor: CONTROLLER,
    label: "redirect('/dashboard')",
    note: { en: 'signed in', ja: 'サインイン完了' },
    text: {
      en: 'The controller redirects to the dashboard.',
      ja: 'コントローラーがダッシュボードにリダイレクトします。',
    },
    fallback: 'Dash[',
  },
  {
    actor: BROWSER,
    label: 'GET /dashboard',
    note: { en: 'every later request', ja: 'それ以降のリクエスト' },
    text: {
      en: 'On each later request the guard reads the user from the session and compares the fingerprint. Changing the password therefore signs out every other session.',
      ja: 'それ以降のリクエストでは、ガードがセッションからユーザーを読み、フィンガープリントを比べます。そのため、パスワードを変えるとほかのセッションはすべてサインアウトされます。',
    },
    fallback: 'Next[',
  },
]

const FAILURE: SequenceStep = {
  actor: CONTROLLER,
  label: 'ValidationException',
  note: { en: 'back to the form', ja: 'フォームに戻る' },
  text: {
    en: 'attempt() returned false, so the controller throws a ValidationException. Inertia receives a 303 back to /login, and the form shows the message without saying which field was wrong.',
    ja: 'attempt() が false を返したので、コントローラーは ValidationException を投げます。Inertia は /login への 303 を受け取り、フォームはどちらの値が違ったかを言わずにメッセージを表示します。',
  },
  link: { href: docPaths('guides', 'validation'), label: { en: 'Read the validation guide', ja: 'バリデーションのガイドを読む' } },
  fallback: 'Fail[',
}

export const SIGN_IN: SequenceDiagram = {
  intro: {
    en: 'Pick the password and follow a sign-in from the form to the next request.',
    ja: 'パスワードが正しいかどうかを選ぶと、フォームから次のリクエストまでのサインインの流れをたどれます。',
  },
  scenarios: [
    { id: 'correct', label: { en: 'Correct password', ja: '正しいパスワード' }, steps: [...ATTEMPT, ...SUCCESS] },
    { id: 'wrong', label: { en: 'Wrong password', ja: '違うパスワード' }, steps: [...ATTEMPT, FAILURE] },
  ],
  intervalMs: 1600,
}
