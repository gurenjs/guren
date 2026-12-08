# テストガイド

`TestApp` を使うと、アプリを HTTP 越しにテストできます。本物のミドルウェアとルートを通してリクエストを送り、レスポンスをアサートします。このページでは、ユーザーとしてログインした状態でのテスト、開発用データベースとの切り分け、メール・イベント・キューのフェイクも扱います。

生成したアプリは Bun のテストランナーでテストを実行し、例として `tests/HomeController.test.ts` が 1 つ入っています。スイートは `bun run test` で実行します（[テストの実行](#テストの実行)を参照）。

## TestApp

`TestApp` はアプリケーションを同じプロセスの中で起動します。ミドルウェアとルーティングはすべて本物のまま動き、リクエストごとにアサーションをメソッドチェーンで書けます。生成したアプリのテストも、`src/app.ts` が export するアプリをこの方法でラップしています。

```ts
import { beforeAll, describe, test } from 'bun:test'
import { TestApp } from '@guren/testing'
import app from '../src/app.js'

describe('Posts', () => {
  let http: TestApp

  beforeAll(async () => {
    http = await TestApp.fromApp(app)
  })

  test('lists all posts', async () => {
    await http.get('/posts').assertOk()
  })

  test('returns 404 for a missing post', async () => {
    await http.get('/posts/999').assertNotFound()
  })
})
```

このページの例では、`TestApp` を `http`、アプリケーションを `app` と呼びます。標準的な HTTP メソッドはすべて使えます。

```ts
await http.get('/posts')
await http.head('/posts/1')              // GET ルートが応答し、ボディは返らない
await http.post('/posts', body)
await http.put('/posts/1', body)
await http.patch('/posts/1', body)
await http.delete('/posts/1')
await http.query('/posts/search', body) // HTTP QUERY (RFC 10008)
```

### アプリの組み立て方を選ぶ

| 組み立て方 | 動かすもの | 使う場面 |
|------------|------------|----------|
| `TestApp.fromApp(app)` | `src/app.ts` が export するアプリ。プロバイダー、`auth`、`i18n`、設定もそのまま | ほとんどのテスト。本番と同じ構成で確かめられる |
| `TestApp.create({ ... })` | 渡したオプションから組み立てたアプリ | 一部分だけを切り出して試すとき、環境変数を上書きして試すとき |
| `TestApp.fromFetch(fetch)` | 任意の fetch 関数 | ハンドラーが Guren アプリケーションではないとき |

### 実アプリをラップする

`fromApp()` は、アプリの boot と fetch ハンドラーのバインドをまとめて行います。同じインスタンスに対して、複数のテストファイルから呼んでも構いません。`boot()` は 1 回だけ実行され、2 回目以降は最初の boot をそのまま使います。起動には、`src/app.ts` が `createApp()` に渡している環境変数のスキーマと config 定義が使われます（詳しくは[設定](./configuration.md#テスト)を参照）。

同じことを手で書いた、次のような長い形を見かけることもあります。

```ts
await app.boot()
http = TestApp.fromFetch((request) => app.fetch(request))
```

この形で書くときは、アロー関数のままにしてください。`fetch` はインスタンスの状態を読むので、バインドしていない `app.fetch` をそのまま `fromFetch` に渡すと、最初のリクエストで例外になります。

### prototype の fixture を切る

[prototype の fixture](./prototype-first.md) にまだ残っているルートは fixture のデータで答えるので、ページだけを確かめるテストは、コントローラーが無くても通ってしまいます。計画のテストでは、fixture を切った `TestApp` を使います。

```ts
http = await TestApp.fromApp(app, { prototypeFixtures: false })
```

この `TestApp` のリクエストにはすべて目印が付きます。`prototype` ハンドラーのルートは、ミドルウェアと契約を通したうえで（ゲストはリダイレクトされ、不正な body には 422 を返します）、501 を返します。そのため、アクションが要るテストは、コントローラーがハンドラーを置き換えるまで失敗します。アプリは fixture を boot では読まず、目印の無い最初のリクエストで読みます。同じアプリから作ったほかの `TestApp` は、どちらを先に作っても fixture のまま答えます。目印は、テスト用ユーザーのヘッダーと同じく、テストモードのときだけ有効です。古い `@guren/core` のアプリは fixture を切れないので、`fromApp()` は fixture に答えさせる代わりにこのオプションを拒否します。`fromApp(app, 'http://example.test')` の形でベース URL を渡す書き方も使え、オブジェクトの形では `baseUrl` で渡します。

### 部品からアプリを組み立てる

`TestApp.create()` は `createApp` と同じオプションを受け取ります。一部分だけで組み立てた構成は、サーバーが実際に動かす構成から離れていきがちです。テストするコードが必要とするものは渡してください。セッションと CSRF のミドルウェアが必要なら `auth` を、コントローラーが `this.t()` / `this.tc()` を呼ぶなら `i18n` を渡します。

```ts
const http = await TestApp.create({
  routes: registerWebRoutes,
  i18n: { supported: ['en'] },
})
```

`process.env` を書き換えずに環境変数を 1 つだけ変えて試したいときは、`config/env.ts` のスキーマを `env` に、上書きする値を `envSource` に渡します。

```ts
import { TestApp } from '@guren/testing'
import env from '../config/env.js'

const http = await TestApp.create({
  env,
  envSource: { CACHE_STORE: 'memory', APP_URL: '' },
  providers: [ReportProvider],
})
```

- `envSource` は `process.env` より先に読まれます。`''` を渡した変数は未設定として扱われます。
- 上書きした値は、プロバイダーやコントローラーが `this.make('env')` で読む値に反映されます。`create()` は `config` 配列を受け取らないので、`config/*.ts` の定義には反映されません。
- 不正な値を渡すと、`create()` が返す Promise は `EnvValidationError` で reject されます。

### Fluent アサーション

リクエストの後ろに、レスポンスのアサーションをそのままつなげて書けます。

```ts
// ステータス
await http.get('/posts').assertOk()                         // 200
await http.get('/posts').assertStatus(200)
await http.post('/posts', data).assertStatus(201)
await http.delete('/posts/1').assertNoContent()              // 204
await http.get('/secret').assertUnauthorized()                // 401
await http.get('/secret').assertForbidden()                   // 403
await http.get('/missing').assertNotFound()                   // 404

// JSON
await http.get('/posts').assertJson({ data: [] })
await http.get('/posts').assertJsonCount(5, 'data')
await http.get('/posts/1').assertJsonPath('post.title', 'Hello')
await http.get('/posts').assertJsonStructure(['data', 'meta'])

// ヘッダーとリダイレクト
await http.get('/posts').assertHeader('content-type', 'application/json')
await http.get('/old-page').assertRedirect('/new-page')
```

## テストでの認証

ログインの手順を通さずに、あるユーザーとしてリクエストを送るには `actingAs()` を使います。

```ts
import { User } from '@/app/Models/User'

const user = await User.create({
  email: 'test@example.com',
  name: 'Test User',
})

// ログイン済みとしてリクエストを送る
await http.actingAs(user).get('/dashboard').assertOk()
await http.actingAs(user).post('/posts', data).assertStatus(201)

// ログインしていなければ、保護されたルートは拒否する
await http.get('/dashboard').assertUnauthorized()
```

### テストでのパスワードハッシュ

パスワードを扱うテストは、何も設定しなくても速く動きます。`TestApp` は `GUREN_TESTING=1` を設定し、この変数がある間、既定のハッシャーは軽いパラメータを使います（scrypt なら N=1024、`hasher: 'argon2'` の Argon2id なら 1 MiB・1 反復）。本番の強さのハッシュは 1 回に 100ms 以上かかるので、もしそれを使えば、次のようなテストでは実行時間のほとんどがハッシュに費やされます。

```ts
const user = await User.create({ email: 'ada@example.com', name: 'Ada', password: 'correct horse battery' })
await http.post('/login', { email: 'ada@example.com', password: 'correct horse battery' }).assertRedirect('/')
```

検証のときはハッシュに埋め込まれたパラメータを読むので、ログインのテストでも本物のハッシュが検証されます。軽いハッシュが本番に残ることもありません。テストの外では `Hash.needsRehash()` が軽いハッシュを古いものと判定し、[暗号化ガイド](./encryption.md)にあるログイン時の再ハッシュで本番の強さに置き換わります。デプロイしたアプリでこの変数が設定されることはありません。

## JSON API のテスト

API エンドポイントには `.json()` を使います。JSON のヘッダーを付けて送るので、バリデーションエラーも含めてアプリは JSON で応答します。

```ts
test('API returns paginated posts', async () => {
  await http.json().get('/api/posts')
    .assertOk()
    .assertJsonStructure(['data', 'meta'])
    .assertJsonCount(10, 'data')
    .assertJsonPath('meta.currentPage', 1)
})

test('API validates input', async () => {
  await http.json().post('/api/posts', { title: '' })
    .assertStatus(422)
    .assertJsonPath('errors.title.0', 'Too small: expected string to have >=1 characters')
})
```

エラーの本文の形は[バリデーション](./validation.md#フォームバリデーションエラー)を参照してください。

## カスタムリクエストヘッダー

`withHeaders()` / `withHeader()` を使うと、すべてのリクエストにヘッダーを付けられます。ロケール、API のバージョン、Bearer トークンなどに使います。`actingAs()` や `json()` と同じく新しい `TestApp` を返すので、組み合わせて使えます。

```ts
test('renders the English locale', async () => {
  const en = http.withHeaders({ 'Accept-Language': 'en' })
  await en.get('/').assertOk()
})

test('accepts an API token', async () => {
  await http
    .withHeader('Authorization', `Bearer ${token}`)
    .json()
    .get('/api/me/tasks')
    .assertOk()
})
```

## テストでのデータベース

### テストデータベースの分離

`bun test` は `NODE_ENV=test` を設定します。生成したアプリの `config/database.ts` はこれを見て、テストのときだけ別の SQLite ファイルを使います。

```ts
// config/database.ts
const database = createSqliteDatabase({
  migrationsFolder: new URL('../db/migrations', import.meta.url),
  seedersFolder: new URL('../db/seeders', import.meta.url),
  filename: (context) => {
    const values = context?.env ?? env.parse(undefined, { mode: 'report' }).values
    return process.env.NODE_ENV === 'test'
      ? values.TEST_DATABASE_URL ?? './data/guren.test.db'
      : values.DATABASE_URL ?? './data/guren.db'
  },
})
```

| 環境 | データベースのファイル | 変更に使う環境変数 |
|------|------------------------|--------------------|
| `bun test` | `./data/guren.test.db` | `TEST_DATABASE_URL`（たとえば並列で走らせる CI のシャードごとに別のファイルを割り当てる） |
| それ以外 | `./data/guren.db` | `DATABASE_URL` |

テストで作ったデータが、開発サーバーで見ているデータに混ざることはありません。どちらのキーも雛形の `config/env.ts` に宣言してあり、アプリの起動時には検証済みの値が `context` で渡されます（[設定](./configuration.md#データベース接続)を参照）。

> [!WARNING]
> データベースを切り替えるのは SQLite の雛形だけです。`--db postgres` や `--db mysql` で作ったアプリはテストでも `DATABASE_URL` を読むので、テストで `resetDatabase()` を呼ぶと開発用のデータベースが空になります。テスト用のデータベースを別に作り、`DATABASE_URL=postgres://guren:guren@127.0.0.1:54322/guren_test bun test` のようにそちらを指定してテストを実行してください。

> [!WARNING]
> `create-guren-app` 1.1.0 以前で生成したアプリは、`NODE_ENV` に関係なく `DATABASE_URL`（または `./data/guren.db`）に書き込みます。そのため、`bun test` が開発サーバーと同じデータベースに書き込んでしまいます。直すには、`filename` オプションを差し替え、`DATABASE_URL` と `TEST_DATABASE_URL` を `config/env.ts` に宣言してください。このファイルがないアプリでは、先に追加します（[設定](./configuration.md#サービスプロバイダを使うアプリ)を参照）。
>
> ```diff
> +import env from './env.js'
> +
>  const database = createSqliteDatabase({
>    migrationsFolder: new URL('../db/migrations', import.meta.url),
>    seedersFolder: new URL('../db/seeders', import.meta.url),
> -  filename: () => process.env.DATABASE_URL || './data/guren.db',
> +  filename: (context) => {
> +    const values = context?.env ?? env.parse(undefined, { mode: 'report' }).values
> +    return process.env.NODE_ENV === 'test'
> +      ? values.TEST_DATABASE_URL ?? './data/guren.test.db'
> +      : values.DATABASE_URL ?? './data/guren.db'
> +  },
>  })
> ```

### テスト間のクリーンアップ

テストごとに空のデータベースから始めるには（SQLite の場合か、`DATABASE_URL` がテスト用のデータベースを指している場合）、`config/database.ts` がすでに export している `resetDatabase()` を `beforeEach` で呼びます。この関数はすべてのテーブルを削除してからマイグレーションを適用し直し、`guren db:reset` と同じ状態にするので、直後からテーブルにクエリできます。

```ts
import { describe, test, expect, beforeEach } from 'bun:test'
import { resetDatabase } from '@/config/database'

describe('User Model', () => {
  beforeEach(async () => {
    await resetDatabase() // 全テーブルを削除してマイグレーションを再適用
  })

  test('creates a user', async () => {
    const user = await User.create({
      email: 'test@example.com',
      name: 'Test User',
    })

    expect(user.id).toBeDefined()
    expect(user.email).toBe('test@example.com')
  })
})
```

### テストごとの後片付けヘルパー

`@guren/testing` には、もっと細かく後片付けするためのヘルパーも 2 つあります。たいていのスイートには必要なく、`resetDatabase()` のほうが簡単です。

| ヘルパー | 登録するフック |
|----------|----------------|
| `useTruncateTables(tables)` | 指定した各テーブルの行をすべて削除する `beforeEach` |
| `useDatabaseTransactions()` | トランザクションを始め、テストの後でロールバックする `beforeEach` / `afterEach` |

どちらも、先に `setTestDatabase()` で登録した次の形の接続に対して動きます。

```ts
interface DatabaseConnection {
  query<T = unknown>(sql: string, params?: unknown[]): Promise<T[]>
  execute(sql: string, params?: unknown[]): Promise<void>
  beginTransaction(): Promise<void>
  commit(): Promise<void>
  rollback(): Promise<void>
}
```

この接続を書く前に、次の点を押さえておいてください。

- Guren はこの接続を用意しません。`config/database.ts` の `getDatabase()` が返すのは内部の Drizzle インスタンスなので、小さなアダプターを書いて、テストを実行する前に `setTestDatabase()` に渡します。
- `useDatabaseTransactions()` には、**モデルが書き込むのと同じ接続**を渡す必要があります。同じファイルに別に開いた 2 本目の接続からは、1 本目の書き込みが見えず、ロールバックもされません。
- PostgreSQL の `getDatabase()` は最大 10 本の接続を持つプールです。そこから `BEGIN` を送ると、その接続は確保されたままになり、次のクエリは別の接続で実行されることがあります。`BEGIN` や `ROLLBACK` を自分で送るアダプターを書くなら、`NODE_ENV` が `test` のときは `clientOptions: { max: 1 }` を指定してください。
- `useTruncateTables()` が発行する `DELETE FROM` はその場でコミットされるので、同じデータベースへの接続ならどれを通しても動きます。
- テーブルは渡した順に空にします。外部キーを検査する接続（Postgres と MySQL のすべての接続と、`getDatabase()` が返す SQLite の接続）では、外部キーが cascade でない限り、子テーブルを親より先に並べてください。

## サービスのフェイク

テストの中で本物のメールを送ったり、本物のリスナーを動かしたり、本物のジョブを積んだり、本物の broadcast を流したりするのは避けます。`fromApp()` で作った `TestApp` には、テスト 1 つの間だけサービスを差し替えるメソッドがあります。

| メソッド | 差し替えるキー | 記録するもの |
|--------|----------|------------------|
| `fakeEvents()` | `events` | `emit()` と `emitParallel()`。リスナーは実行されない |
| `fakeQueue()` | `queue` | `Job.dispatch()`、`dispatchAfter()`、`QueueManager.dispatch()` を含むすべての積み込み。遅延つきのジョブも積んだ時点で数える。`Job.dispatch()` は既定のアプリ（最後に作られたアプリ）から解決するので、それが別のアプリならそちらにもフェイクをバインドする |
| `fakeMail()` | `mail` | `mail` のバインディングを通して送ったメール。アプリに設定した既定の `from` も付く。`queue()` で送ったメールはキューに積まれたジョブなので `fakeQueue()` が記録し、通知のメールはチャネルが持つマネージャーを通る |
| `fakeNotifications()` | `notifications` | `send()`、`sendNow()` と `*ToMany()` の各形、`via()` が返したチャネルも含む。チャネルは呼ばれない。すぐ送る通知は `shouldSend()` が許したときだけ記録し、キューに積む通知は積んだものとして記録する（`shouldSend()` はワーカーが配信時に確かめるため） |
| `fakeBroadcasts()` | `broadcast` | `broadcastEvent()` をクライアントが購読する名前とチャネルで記録する。`broadcastOn()` がチャネルを返さないイベントはどのクライアントにも届かないので記録しない。`broadcast()`、`toChannel()`、`toPrivate()`、`toPresence()` からの送信もすべて記録する |

どのメソッドもアサーションを持つフェイクを返します。必要なテストの中で `using` を使って受け取っておけば、テストの終わりにアプリ本来のサービスに戻ります。

```ts
import { beforeAll, test } from 'bun:test'
import { TestApp } from '@guren/testing'
import app from '../src/app.js'
import { OrderPlaced } from '../app/Events/OrderPlaced.js'
import { ProcessOrderJob, type ProcessOrderPayload } from '../app/Jobs/ProcessOrderJob.js'

let http: TestApp

beforeAll(async () => {
  http = await TestApp.fromApp(app)
})

test('placing an order announces it', async () => {
  using events = http.fakeEvents()

  const client = await http.withCsrf()
  await client.post('/orders', { sku: 'book' }).assertRedirect('/orders')

  events.assertDispatched(OrderPlaced, (event) => event.sku === 'book')
})

test('placing an order mails a receipt', async () => {
  using mail = http.fakeMail()

  const client = await http.withCsrf()
  await client.post('/orders', { sku: 'book', email: 'ada@example.com' }).assertRedirect('/orders')

  mail.assertSentTo('ada@example.com')
  mail.assertSentWithSubject('Your order')
})

test('placing an order queues the processing job', async () => {
  using queue = http.fakeQueue()

  const client = await http.withCsrf()
  await client.post('/orders', { sku: 'book' }).assertRedirect('/orders')

  queue.assertPushed<ProcessOrderPayload>(ProcessOrderJob, (payload) => payload.sku === 'book')
})
```

この例は、CSRF トークンを検査する `createApp({ auth })` のアプリを前提にしています。`http.withCsrf()` は `/` を一度取得し、以降のすべてのリクエストでセッションの Cookie と CSRF トークンを送る `TestApp` を返します。これで、`POST` もブラウザーからの送信と同じように検査を通ります。

`auth` を使わないアプリでは CSRF を検査しないうえ、トークンが発行されないので `withCsrf()` は例外を投げます。その場合は `http.post()` をそのまま呼んでください。

フェイクはバインディングを差し替えるので、テストがバインドする前にサービスを解決したコードは本物を持ち続けます。アクションの中で `this.make('events')` を呼ぶコントローラーにはフェイクが渡りますが、`boot()` でマネージャーを受け取ったプロバイダーには渡りません。`TestApp.fromFetch()` と `fromWorkers()` にはコンテナがないので、これらのメソッドは例外を投げます。同じサービスのフェイクは、先に作ったものを破棄するまで 2 つ目を作れません。アプリを共有して同じサービスをフェイクするテストは、1 つずつ順に実行してください。

### フェイクを自分でバインドする

`fake*()` のメソッドは、記録するマネージャーをバインドしています。`TestApp` を使わないテストなどで、アプリのコンテナに自分でバインドすることもできます。コンテナの各キーにはマネージャーが入っていて、フェイクはその 1 段下の部品にあたるので、マネージャーに包んでからバインドします。

| キー | 入っているマネージャー | フェイクのバインド方法 |
|------|------------------------|------------------------|
| `events` | `EventManager` | `fakeEvent()` は内部のマネージャーを通して記録する。`events.getManager()` をバインドする |
| `mail` | `MailManager` | `fakeMail()` はトランスポート。本物の `MailManager` に登録し、そのマネージャーをバインドする |
| `queue` | `QueueManager` | `fakeQueue()` はドライバー。`createQueueManager()` のファクトリーから返し、そのマネージャーをバインドする |

イベントのフェイクをバインドしている間はリスナーが実行されず、リスナーが始めるはずのジョブやメールも動きません。

フェイクをマネージャーに包まずに直接バインドすると、最初に使われたところで失敗し、リクエストは 500 を返します。

| 直接バインドしたもの | エラー |
|---|---|
| `events` に `fakeEvent()` | `this.make("events").emit is not a function` |
| `mail` に `fakeMail()` | `manager.getDefaultFrom is not a function` |
| `queue` に `fakeQueue()` | `manager.getDefaultDriverName is not a function` |

バインドするタイミングには決まりが 2 つあります。

- **テストの中で `using` を使ってバインドします。** `fake()` は破棄できるオブジェクト（disposable）を返すので、`using` で受け取っておけば、テストの終わりにアプリ本来のバインディングに戻ります。`fromApp()` を呼ぶテストファイルはどれも同じアプリのインスタンスを共有するので、`beforeAll` でバインドしたまま戻さないフェイクは、後から実行されるファイルにも残ってしまいます。
- **`fromApp()` がアプリを起動した後でバインドします。** プロバイダーは起動中に本物のサービスを解決します。その前にバインドしたフェイクは完全な `EventManager` の代わりにプロバイダーへ渡され、セットアップが失敗します。

`assertPushed` には、ペイロードの型を明示して渡してください。ジョブクラスだけではペイロードの型が TypeScript に伝わらず、述語の引数が `unknown` になります。

`setQueueDriver(fakeQueue().getDriver())` でも `Job.dispatch()` を横取りできますが、この方法は 2.23.0 で非推奨になり、3.0.0 で削除されます。

### 使えるアサーション

`FakeMail` は組み立て済みのメッセージを記録し、それを作った `Mail` クラスは記録しません。そのため、アサーションでは宛先、件名、本文を確かめます。

**FakeMail:**

| メソッド | 説明 |
|--------|-------------|
| `assertSent(callback?)` | メールが送信された。callback を渡した場合は、送信されたどれかがそれに一致する |
| `assertSentTimes(count)` | 送信されたメールが全部でちょうど `count` 通ある |
| `assertNothingSent()` | メールが 1 通も送信されていない |
| `assertSentTo(email)` | そのアドレス宛てにメールが送信された |
| `assertSentFrom(email)` | そのアドレスからメールが送信された |
| `assertSentWithSubject(subject)` | 件名がこの文字列と完全に一致するメールがある |
| `assertSentWithBodyContaining(text)` | テキストか HTML の本文に `text` を含むメールがある |
| `assertSentWithCc(email)`、`assertSentWithBcc(email)` | そのアドレスを CC または BCC に含むメールがある |
| `assertSentWithAttachment(filename)` | このファイル名の添付を持つメールがある |
| `sent()`、`sentTo(email)` | 記録されたメールを返す。すべて、または 1 つのアドレス宛てのもの |

**FakeEvent:**

| メソッド | 説明 |
|--------|-------------|
| `assertDispatched(event, callback?)` | イベントがディスパッチされた。callback を渡した場合は、どれかのインスタンスがそれに一致する |
| `assertDispatchedTimes(event, count)` | イベントがちょうど `count` 回ディスパッチされた |
| `assertDispatchedWith(event, data)` | `data` のプロパティをすべて `===` で満たすインスタンスがある |
| `assertDispatchedInOrder(events)` | この順にディスパッチされた。間に別のイベントが入ってもよい |
| `assertNotDispatched(event)` | イベントがディスパッチされていない |
| `assertNothingDispatched()` | イベントが 1 つもディスパッチされていない |
| `dispatched(event)` | 記録されたそのイベントのインスタンスを返す |

**FakeQueue:**

| メソッド | 説明 |
|--------|-------------|
| `assertPushed(job, callback?)` | ジョブが積まれた。callback を渡した場合は、どれかのペイロードがそれに一致する |
| `assertPushedTimes(job, count)` | ジョブがちょうど `count` 回積まれた |
| `assertPushedOn(queue, job)` | ジョブが指定した名前のキューに積まれた |
| `assertPushedWithDelay(job, delay)` | ジョブがこの遅延（ミリ秒）で積まれた |
| `assertNotPushed(job)` | ジョブが積まれていない |
| `assertNothingPushed()` | ジョブが 1 つも積まれていない |
| `pushed(job)` | 記録されたそのジョブの積み込みを返す |

**FakeNotifications:**

| メソッド | 説明 |
|--------|-------------|
| `assertSent(notification, callback?)` | 通知が送信された。callback を渡した場合は、記録のどれかがそれに一致する |
| `assertSentTimes(notification, count)` | 通知がちょうど `count` 回送信された |
| `assertSentTo(notifiable, notification)` | 通知がこの notifiable に送信された。`===` で比べる |
| `assertNotSent(notification)` | 通知が送信されていない |
| `assertNothingSent()` | 通知が 1 つも送信されていない |
| `sent(notification)` | 記録を返す。インスタンス、notifiable、`channels`、キューに積まれたか（`queued`）を持つ |

**FakeBroadcasts:**

どのメソッドも、イベントクラスか、クライアントが購読する broadcast の名前を受け取ります。

| メソッド | 説明 |
|--------|-------------|
| `assertBroadcast(event, callback?)` | broadcast された。callback を渡した場合は、記録のどれかがそれに一致する |
| `assertBroadcastTimes(event, count)` | ちょうど `count` 回 broadcast された。`broadcastEvent()` 1 回は、チャネルがいくつでも 1 回と数える |
| `assertBroadcastOn(channel, event)` | そのチャネルに broadcast された |
| `assertNotBroadcast(event)` | broadcast されていない |
| `assertNothingBroadcast()` | 何も broadcast されていない |
| `broadcastsOf(event)` | 記録を返す。`name`、`channels`、`data`、`event` のインスタンスを持つ |

5 つとも `clear()` を持っているので、複数のテストで同じフェイクを使い回すときは記録を消せます。

## コンソールコマンド

`http.console()` は、コンソールコマンドをテストのプロセス内で実行し、終了コードと出力を返します。`src/console.ts` がエクスポートしているカーネルとコマンド名を渡し、続けて引数をターミナルで打つときと同じ形で並べます。

```ts
import { kernel } from '../src/console'

test('posts:scheduled lists the posts waiting to publish', async () => {
  const result = await http.console(kernel, 'posts:scheduled', '--days=7')

  result.assertExitCode(0)
  expect(result.stdout).toContain('2 posts scheduled')
})
```

`result.stdout` と `result.stderr` は、色のない出力を 1 行ずつ入れた配列です。`stdout` には、コマンドの出力（`this.line()`、`this.info()`、`this.table()`）に書いた内容がすべて入ります。`stderr` には `this.error()` の内容が入り、コマンドが投げたエラーのメッセージもここに含まれます。`assertExitCode()` が失敗したときは、`stderr` の末尾の数行がメッセージに表示されます。

次の点に注意してください。

- カーネルには、テスト対象のアプリケーションの上に作ったものを渡します。別のカーネルで実行すると、コマンドはテストがフェイクをバインドしていないコンテナからサービスを解決します。
- カーネルに登録されていない名前は拒否されます。カーネル自身が応答する `help`、`--help`、`-h`、`list` も同じです。そのため、終了コード `1` を期待するテストが、存在しないコマンドを相手に通ることはありません。
- `console.log` で出した行は取り込まれません。コマンドの出力を通して書いてください。
- 入力を求めるコマンド（`ask()`、`confirm()`、`choice()`、`secret()`）はターミナルからの入力を待つので、テストでは実行できません。
- 同じカーネルへの呼び出しは、テストが同時に始めても 1 つずつ順番に実行されます。

## 並び順のアサーション

`assertOrdered()` は、行が指定した順に並んでいることを確かめます。失敗したときは、順序に反している 2 行がメッセージに表示されます。コンソールコマンドの結果とレスポンスのどちらでも使えます。

コマンドの場合は、出力の 1 行をどうフィールドに分けるかと、並び替えに使うキーを指定します。

```ts
const result = await http.console(kernel, 'posts:scheduled')

result.assertOrdered({
  rows: { lines: { separator: 'tab', fields: ['id', 'title', 'publishedAt'] } },
  by: [
    { key: 'publishedAt', direction: 'asc' },
    { key: 'id', direction: 'asc', as: 'number' },
  ],
})
```

レスポンスの場合は、配列のある場所を指定します。

```ts
await http.json().get('/posts/1')
  .assertInertia('posts/Show')
  .assertOrdered({ rows: { prop: 'comments' }, by: [{ key: 'id', direction: 'asc' }] })

await http.json().get('/api/posts')
  .assertOrdered({ rows: { json: 'data' }, by: [{ key: 'publishedAt', direction: 'desc' }] })
```

| `rows` | 読み取る場所 | 1 行の中身 |
|--------|-----------|----------|
| `{ lines: { separator, fields } }` | `stdout` の各行。空行は除き、`tab`、`comma`、連続する `space` のいずれかで分ける | 名前を付けたフィールド |
| `{ prop: 'comments' }` | Inertia ページの props の中の、ドット区切りのパス | オブジェクト |
| `{ json: 'data' }` | JSON ボディの中の、ドット区切りのパス。`''` はボディそのもの | オブジェクト |

数値は数値として、文字列は文字の順で比べるので、`toISOString()` で書いた日時は時刻の順に並びます。出力の行のフィールドは文字列なので、そのままでは `10` が `9` より前になります。数値として比べたいキーには `as: 'number'` を付けてください。レスポンスの行でも、`"9.50"` のように文字列で返る decimal 列には同じ指定が使えます。これ以外の変換は行いません。2^53 を超える整数や、有効数字が 15 桁を超える小数の文字列のように、数値で正確に表せない値は、丸めずに読み取れないものとして扱います。キーがない行、`null`、行によって数値と文字列が混ざるキー、フィールドの数が合わない行があると、読み取れなかったものとして失敗し、該当する行がメッセージに表示されます。

### 失敗しようのない行

順序の誤りを示せない行に対しても、アサーションは失敗します。`by` のどのキーも、隣り合う 2 行の順序を少なくとも 1 組は決めている必要があります。つまり、それより前のキーがすべて等しく、そのキーの値が異なる 2 行です。行が 1 つしかない場合や、上のコマンドの例で `publishedAt` が同じ投稿が 1 組もない場合は、そのキーを無視する実装でも通ってしまうので、キーがどの組の順序も決めていないこと（`unexercised`）を理由に失敗します。上の例を通すには投稿が 3 件要ります。公開日時が 2 通りあり、その一方に 2 件の投稿がある状態です。

次の 2 点は、このアサーションでは確かめられません。

- 期待する順に挿入した行は、並び替えをまったくしていないクエリでも通ります。行は別の順で挿入してください。
- どの行が含まれているかは確かめません。[`assertRows()`](#行のアサーション) で確かめてください。

### 失敗の読み方

```text
Order violated: publishedAt asc, at rows 1 and 2
  1: 12\tFriday\t2026-12-11T09:00:00.000Z
  2: 14\tThursday, later\t2026-12-10T09:00:00.000Z
guren:order {"outcome":"violated","key":"publishedAt","direction":"asc","at":1,"rows":["12\tFriday\t2026-12-11T09:00:00.000Z","14\tThursday, later\t2026-12-10T09:00:00.000Z"]}
```

1 行目にキーと行の番号が、続く 2 行にその行の内容が表示されます。タブなどの制御文字はエスケープされます。レスポンスの場合、行として表示されるのは `by` のキーの値だけです。最後の行は、同じ内容をツール向けに JSON で書いたものです。`outcome` は `violated`（順序に反している）、`unexercised`（順序を決める組がない）、`unreadable`（読み取れない）のいずれかです。

## 行のアサーション

`assertRows()` は、レスポンスやコマンドの出力にどの行が含まれるかを確かめます。`has` には含まれるべき行を、`missing` には含まれてはいけない行を書きます。行を読み取る場所は `assertOrdered()` と同じ 3 種類です。

```ts
await http.json().get(`/posts/${post.id}`)
  .assertInertia('posts/Show')
  .assertRows({ rows: { prop: 'comments' }, has: { body: 'Still here' } })
  .assertRows({ rows: { prop: 'comments' }, missing: { body: 'Spam' } })

result.assertRows({
  rows: { lines: { separator: 'tab', fields: ['id', 'title', 'publishedAt'] } },
  missing: { title: 'Published last week' },
})
```

パターンは、行の中のドット区切りのパスと、そこにあるべき値の組です（`{ 'author.name': 'Ada' }`）。すべてのパスの値が書いた値と等しい行が、パターンに一致します。比較は JSON として行い、数値は値で、文字列は完全一致で、配列は要素ごとに、オブジェクトはキーの順を問わずキーごとに比べます。型の変換はしないので、`'1'` は `1` に一致しません。出力の行のフィールドは文字列です。1 回の呼び出しで書けるパターンは、`has` と `missing` それぞれ 1 つです。2 行目は別の呼び出しで確かめます。

`{ prop: 'post' }` のようにオブジェクトを指すパスは、1 行として読み取ります。1 件のレコードの項目も同じ呼び出しで確かめられます。

### 失敗しようのない行

- 空の一覧に対する `missing` は、何も表示しない実装でも通るので、`unexercised`（確かめようがない）として失敗します。除かれる行のほかに、表示されたままの行も用意してください。
- `posts.data` のようなパスで、隣の `meta`（または `pagination.meta`）に次のページがあると書かれている場合も、`unexercised` として失敗します。目的の行が次のページにあるかもしれないからです。用意する行は 1 ページに収まる件数にしてください。
- パターンのパスは、すべての行で、行自身のプロパティとして読み取ります。パスを持たない行があると `unreadable`（読み取れない）として失敗するので、`missing` のキーの綴りを誤っても気づかずに通ることはありません。`null` は値として比べます。
- 遅延 props は最初のレスポンスに含まれないので、指定すると `unreadable` として失敗します。部分リロードでその props を取得し、そのレスポンスに対して確かめてください。

`missing` に書いた行がそもそも作られたかどうかは、`assertRows()` では分かりません。同じテストの中で、データベースにあることも確かめてください。

### 失敗の読み方

```text
Rows violated: the Inertia prop "comments" holds a row the test expects it to leave out, at row 2
  missing: {"body":"Spam"}
  2: {"body":"Spam"}
guren:rows {"outcome":"violated","expected":"missing","pattern":{"body":"Spam"},"at":2,"count":2,"rows":["{\"body\":\"Spam\"}"]}
```

`violated` の失敗で行として表示されるのは、パターンのパスの値だけです。`has` に一致する行がないときは、最初の 5 行を表示します。`unreadable` の失敗では、読み取れなかった行がそのまま表示されます。最後の行は、同じ内容をツール向けに JSON で書いたものです。`expected` は `has` か `missing`、`outcome` は並び順と同じく `violated`、`unexercised`、`unreadable` のいずれかです。

## テストの実行

```bash
# スイート全体
bun run test

# 1 ファイルだけ
bun test tests/HomeController.test.ts

# テストファイルを生成
bunx guren make:test posts/PostController
```

`make:test` は `bun:test` のファイルを書き出します。アプリに `vitest.config.*` があるか `vitest` に依存している場合は Vitest のファイルになります。`--runner bun` か `--runner vitest` で明示的に選べます。

## ブラウザテスト

`TestApp` はブラウザを開かないので、フォームのラベルが表示されていないことや、ルートが別のページを描画していることには気づけません。こうした問題は、`bunx guren add browser-tests` で導入する Playwright のブラウザテストで確かめます。テストはアプリを起動して、本物のブラウザで開きます。spec はページごとと、承認済みの計画のビューごとに `bunx guren browser:map` が生成します。実行は `bun run test:browser` で、`guren gate` では実行されません。

計画の振る舞い（フォームに入力して送信し、遷移先のページを確かめる）もブラウザで実行するときは、`--behaviours --agent claude-code` を付けます。エージェントには `codex` も指定でき、エージェントを使わないなら `none` にします。このテストは `bun run test:behaviours` で実行します。CI で実行する `bun run test:behaviours:ci` は記録したステップを再生するだけなので、ログインは要りません。

導入から CI までの流れは、[ブラウザテスト](./browser-tests.md)で 2 種類のテストを順に説明しています。各コマンドが書き出すファイルとコミットするものは、CLI リファレンスの [`add browser-tests`](./cli.md#add-browser-tests) と[振る舞いの spec](./cli.md#振る舞いの-spec) にまとめてあります。

## アプリを使わずにコントローラーをテストする（Vitest）

コントローラーのテストは、たいてい `TestApp` で足ります。Vitest を追加して、モデルをモックしたうえでコントローラー単体をテストしたい場合は、`@guren/testing` の次のヘルパーを使います。

- `createControllerContext(url, init?)` は、コントローラーが読むリクエストのコンテキストを作ります。
- `createControllerModuleMock()` は `vi.mock('@guren/core', …)` に渡すモックです。この `Controller` はフレームワーク本体の `Controller` を継承していて、`inertia()` は起動済みのアプリなしで描画し、`make()` はコンテキストの値から解決します。
- `createGurenControllerModule()` は、フレームワークの `Controller` を継承しない、軽い独立した `Controller` のスタブを返します。`setContext`、`make`、`text`、`inertia`、`view` だけを使うコードに向いています。
- `readInertiaResponse(response)` は、Inertia のレスポンスを `{ format, payload, body }` の形にそろえ、アサーションを書きやすくします。

この構成に特有の問題が 2 つあります。

- `vi.mock is not a function` が出たら、そのファイルを Bun が実行しています。Vitest のファイルは `bun test` ではなく `bunx vitest` で実行してください。
- `ReferenceError: document is not defined` が出たら、DOM を必要とするテストが jsdom の外で実行されています。そのファイルの環境を `jsdom` にしてください。

### jsdom でのファイルアップロード

Vitest の `jsdom` 環境では、`FormData` に入れて送った `File` がアクションに届かず、`this.file()` には何も見えません。アップロードを読むアクションを `createControllerContext(url, { method: 'POST', body: formData })` でテストすると起きます。

jsdom がグローバルの `File` と `Blob` を独自のクラスに置き換えるため、Node 組み込みの `fetch`（undici）が multipart のボディを組み立てられなくなるのが原因です。症状は Vitest と Node のバージョンによって異なり、テストのタイムアウト、undici の内部での失敗、`this.file()` が `null` のままテストが通る、のいずれかになります。コントローラーのテストは DOM を描画しないので、ファイルの先頭行に次のコメントを書いて Node 環境で実行してください。

```ts
// @vitest-environment node
import { describe, expect, it } from 'vitest'
```
