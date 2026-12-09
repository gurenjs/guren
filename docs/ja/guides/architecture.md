# アーキテクチャ

Guren は、Laravel の設計を TypeScript に持ち込んだフルスタック MVC フレームワークです。Bun の上で動き、HTTP は Hono、データベースは Drizzle ORM、画面は Inertia.js と React が受け持ちます。このページでは、リクエストがアプリの中をどう進むかを最初に示し、そのあと構成要素を 1 つずつ説明します。

## ハイレベルな流れ

アプリは最初に一度だけ起動し、そのあとはすべてのリクエストを同じ経路で処理します。

```mermaid
flowchart LR
  Create["createApp()"]
  Register["プロバイダーの<br/>register()"]
  Mount["ルートを<br/>マウント"]
  Boot["プロバイダーの<br/>boot()"]
  Listen["listen()"]
  Requests["リクエスト<br/>（下の図）"]

  Create --> Register --> Mount --> Boot --> Listen --> Requests
```

構成要素は次のとおりです。

1. **コンテナとプロバイダー**: 起動時に `ServiceProvider` のクラスが、IoC コンテナにサービスを登録します。
2. **ルーティング**: `routes/web.ts` の registrar が、アプリごとの `Router` にルートを定義します。
3. **コントローラー**: `Controller` を継承したクラスで、`static inject` による依存注入が使えます。
4. **モデル**: `defineModel(table)` が、Drizzle のテーブルからモデルのクラスを作ります。
5. **ビュー**: `resources/js/pages/` の React コンポーネントを、Inertia.js 経由で描画します。

## リクエストライフサイクル

<!-- interactive: request-lifecycle -->

```mermaid
flowchart LR
  Hono["1. Hono が<br/>リクエストを受信"]
  Global["2. グローバル<br/>ミドルウェア"]
  Route["3-4. ルート解決<br/>ルートミドルウェア<br/>モデルバインディング"]
  Ctrl["5-6. コントローラー<br/>モデル経由で DB"]
  Inertia["7. this.inertia()"]
  Client["8. クライアントが<br/>ハイドレート"]

  Hono --> Global --> Route --> Ctrl --> Inertia --> Client
```

1. Hono が HTTP リクエストを受け取ります。
2. グローバルミドルウェア（セッション、CSRF、レート制限など）が実行されます。
3. アプリケーションのルーターが一致するハンドラーを見つけ、ルート単位のミドルウェアを実行します。
4. ルートモデルバインディングが、バインドしたパラメーターをモデルに解決します。
5. 依存を注入した状態でコントローラーが作られます。
6. コントローラーのメソッドが実行され、モデルを通してデータベースにアクセスします。
7. `this.inertia()` がデータをビューに渡し、Inertia のレスポンスを組み立てます。
8. 最初の読み込みではクライアントが React をハイドレートし、それ以降の画面遷移は Inertia が SPA として行います。

## プロジェクト構成

```tree
my-app/
├── app/
│   ├── Http/Controllers/   # コントローラー
│   └── Models/             # `defineModel()` で作るモデル
├── bin/                    # `serve.ts`（サーバー）と `console.ts`
├── config/                 # アプリとデータベースの設定
├── db/                     # スキーマ、マイグレーション、シーダー
├── lang/                   # 翻訳カタログ
├── resources/js/pages/     # Inertia で描画する React ページ
├── routes/                 # ルートの registrar（`routes/web.ts`）
├── src/                    # アプリのブートストラップ（`src/app.ts`, `src/main.ts`）
└── tests/                  # テスト
```

ディレクトリは、ジェネレーターを使うときに必要なものが増えていきます。たとえば `bunx guren make:provider` は `app/Providers/` を、`make:job` は `app/Jobs/` を作ります。

## 命名規約
- コントローラー、モデル、HTTP アプリのように、クラスや型を 1 つだけエクスポートするファイルは `PascalCase.ts` とし、ファイル名をエクスポート名に揃えます。
- 関数やユーティリティを集めたモジュールは `kebab-case.ts`（例: `dev-assets.ts`, `inertia-assets.ts`）とし、クラス中心のモジュールと見分けられるようにします。
- 1 つのディレクトリの中ではどちらかに揃えます。たとえば `app/Http/Controllers/` や `app/Models/` に新しいクラスを置くなら PascalCase、ヘルパーが中心のディレクトリなら kebab-case のままにします。

## サービスコンテナ

IoC コンテナは Guren の中心にある仕組みです。アプリが動いている間、サービスの登録、解決、依存注入をまとめて受け持ちます。

### サービスの登録

```ts
import { ServiceProvider } from '@guren/core'
import { CacheManager } from '@guren/core'

export default class CacheProvider extends ServiceProvider {
  register(): void {
    this.container.singleton('cache', () => {
      return new CacheManager({ driver: 'memory' })
    })
  }

  boot(): void {
    // すべてのプロバイダーの register() が終わってから実行される
    const cache = this.container.make<CacheManager>('cache')
    cache.initialize()
  }
}
```

### サービスの解決

```ts
// 型付きで解決する
const events = container.make<EventManager>('events')
const cache = container.make<CacheManager>('cache')

// テストでは偽物に差し替える
container.fake('events', mockEventManager)
```

### ファサード

ファサードは、コンテナから解決したサービスを静的なメソッドで呼べるようにする仕組みです。書き方は短くなり、テストではコンテナ側で差し替えられます。

```ts
import { createFacades } from '@guren/core'

const { Cache, Events } = createFacades(app.container)

// コンテナから手で解決しなくても、どこからでも使える
await Cache.get('user:1')
await Cache.put('user:1', userData, 3600)

Events.dispatch(new UserRegistered(user))
```

## サービスプロバイダ

プロバイダーはすべて `ServiceProvider` を継承し、`register()` と、必要なら `boot()` を実装します。

```ts
import { ServiceProvider } from '@guren/core'

export default class AppServiceProvider extends ServiceProvider {
  register(): void {
    // サービスをコンテナに登録する
    this.container.singleton('myService', () => new MyService())
  }

  boot(): void {
    // すべてのプロバイダーの register() が終わってから実行される
    // ほかのサービスを解決してよい
    const db = this.container.make<Database>('db')
  }
}
```

- **`register()`**: サービスをコンテナに登録します。ほかのサービスはまだ登録されていないことがあるので、ここでは解決しません。
- **`boot()`**: すべてのプロバイダーの `register()` が終わってから呼ばれます。ほかのサービスを解決して使えます。

> **グローバルミドルウェアは `register()` で追加してください。** ルートは
> `register()` と `boot()` の**間**にマウントされます。Hono はマッチしたルートより
> 前に登録されたミドルウェアしか適用しないので、`boot()` から `app.use()` を
> 呼んでも、そのミドルウェアはルートに対して実行されません。翻訳ファイルなどを
> 先に読み込む必要があれば、どちらのフックも `async` にしてかまいません。
>
> ```ts
> export default class I18nProvider extends ServiceProvider {
>   async register(): Promise<void> {
>     const i18n = createI18n({ locale: 'ja', fallbackLocale: 'en', path: './lang' })
>     await i18n.loadLocales(['en', 'ja'])
>     this.container.instance('i18n', i18n)
>
>     const app = this.container.make<Application>('app')
>     app.use('*', localeMiddleware) // boot() ではなく register() で
>   }
> }
> ```

### 起動の失敗と再試行

`app.boot()` を同時に呼び出すと、同じ起動処理を待ちます。失敗後にもう一度呼び出すと、失敗した段階から再開します。成功済みの起動コールバック、ルート登録、ルートのマウント、開発用エンドポイントは再実行しません。プロバイダーの登録と起動も、成功したものは繰り返しません。`app.booted()` は、実行中の起動処理があればその完了を待ちます。

失敗したフックが、すでにアプリや外部サービスの状態を変更している場合があります。Guren はその変更を巻き戻しません。フックを再実行しても問題ないようにするか、失敗時に途中までの処理を後始末してください。それができない場合は、確保したリソースを解放してから新しいアプリを作成します。成功済みのコールバックは再実行されないため、設定やルートを変更して起動し直す場合も新しいアプリが必要です。

## ルーティング
`routes/web.ts` は registrar を export し、アプリごとのルーターを設定します。

```ts
import { Router, requireAuthenticated } from '@guren/core'
import PostController from '@/app/Http/Controllers/PostController'

export function registerWebRoutes(baseRouter: Router): void {
  const router = baseRouter.aliasMiddleware('auth', requireAuthenticated())
  router.bind('post', Post)

  router.get('/', [PostController, 'index'])
  router.middleware('auth').group((auth) => {
    auth.get('/posts/:post', [PostController, 'show'])
  })
}
```

- `Application` ごとに独立したルーターがあるので、テストや複数のアプリの間でルートの状態は共有されません。
- コントローラーは `[Class, 'method']` のタプルで指定します。
- ルートモデルバインディングが、ルートのパラメーターからモデルのインスタンスを自動で解決します。

## コントローラー
コントローラーは `Controller` を継承し、`static inject` で依存を注入できます。レスポンスは `this.inertia()`、`this.json()`、`this.created()`、`this.noContent()` などのヘルパーで返します。

```ts
import { Controller, paginate, type PaginatedPageProps } from '@guren/core'
import { PostResource, type PostResourceData } from '@/app/Http/Resources/PostResource'
import { pages } from '@/.guren/pages.gen'

type PostsIndexProps = PaginatedPageProps<PostResourceData>

export default class PostController extends Controller {
  static inject = ['cache'] as const

  constructor(private cache: CacheManager) {
    super()
  }

  async index() {
    const result = await Post.where('status', 'published').paginate({ page: 1, perPage: 15 })
    const paginator = paginate(result, { path: this.request.path ?? '/posts' })

    return this.inertia(pages.posts.Index, {
      data: result.data.map((post) => new PostResource(post).toJSON()),
      pagination: {
        meta: paginator.meta(),
        links: paginator.links(),
      },
    } satisfies PostsIndexProps)
  }

  async store() {
    const data = await this.validateBody(StorePostSchema)
    const post = await Post.create(data)
    return this.created({ post })
  }
}
```

- `this.ctx`: Hono のコンテキスト全体
- `this.request`: 内部の Request へのショートカット
- `this.inertia(component, props, options)`: Inertia レスポンスを作る
- `this.validateBody(schema)`: リクエストのデータを検証し、型の付いた値を返す
- `await this.input('key')`, `this.query('key')`: 入力を読むヘルパー

## モデルと ORM
モデルは通常 `defineModel(table)` で作り、テーブル定義そのものを通して Drizzle とつながります。つなげて書けるクエリビルダー、スコープ、フック、論理削除、属性のキャスト、一括代入の保護がそろっています。

```ts
export type PostRecord = typeof posts.$inferSelect

export class Post extends defineModel(posts) {
  static fillable = ['title', 'content', 'status']
  static casts = { metadata: 'json', publishedAt: 'date' }

  static scopes = {
    published: (q: QueryBuilder<PostRecord>) => q.where('status', 'published'),
  }

  static hooks = {
    creating: async (data) => { data.slug = slugify(data.title) },
  }
}
```

- `Model.all()`, `Model.find(id)`, `Model.findOrFail()`, `Model.first()`, `Model.create(data)` など、Laravel 風のヘルパーが使えます。
- クエリビルダーはつなげて書けます: `Post.where('status', 'published').orderBy('createdAt', 'desc').limit(10).get()`
- 静的ヘルパーの型はテーブルから推論されます（例: `Post.find()` は `PostRecord | null` を返します）。
- `DatabaseProvider` のようなプロバイダーを登録すると、すべてのモデルでアダプターが使えるようになります（このプロバイダーは内部で `bootModels()` を呼び、`DrizzleAdapter.configure(db)` を実行します）。ビルダーで書けない結合などは `Model.newQuery().toDrizzle()` で書くと、モデルのスコープを保ったまま Drizzle に渡せます。Drizzle の DB インスタンスを直接使った場合は、モデルを経由しません。

## Inertia.js とビュー
- React ページは `resources/js/pages/` の下に置き、コンポーネント名で参照します。
- 最初の訪問では、サーバーが HTML 全体を返し、ページの props を `<script data-page="app" type="application/json">` 要素に入れます。Vite が `resources/js/app.tsx` から作るクライアントのバンドルがそれを読み、React をハイドレートします。
- そのあと `<Link>` や `router.visit()` で移動すると、`X-Inertia` ヘッダー付きでリクエストを送り、同じページオブジェクトを JSON で受け取ります。差し替わるのはページのコンポーネントだけです。

## アプリケーションのブート
生成されたプロジェクトの `src/main.ts` は、次の順に処理を進めます。

1. `routes/web.ts` から registrar を export します。
2. プロバイダーとルートを渡してアプリを作ります。
   ```ts
   const app = createApp({
     routes: registerWebRoutes,
     providers: [DatabaseProvider, AuthProvider, EventServiceProvider],
   })
   ```
3. `await app.boot()` で、ルートのマウント、プロバイダーの register と boot の実行、ミドルウェアの準備を行います。
4. `await app.listen()` で HTTP サーバーを起動します。戻り値は実際にバインドしたアドレス `{ port, hostname, url }` です。このポートは、要求したポートと同じになるとは限りません。`port: 0` を指定すると OS が空きポートを選び、本番以外では指定したポートが使用中なら次のポートに移るからです。ポート番号は、要求した値ではなく戻り値から読み取ってください。

   ```ts
   const { url, port } = await app.listen({ port: 3333 })
   console.log(`listening on ${url}`) // 実際にバインドされたポート
   ```

   別のポートに移らず、`EADDRINUSE` ですぐに失敗させたい場合は、`portFallback: false` を渡すか `GUREN_STRICT_PORT=1` を設定します。

   どちらもアプリのサーバーのポートにだけ効きます。`listen()` が起動する Vite dev サーバーは `GUREN_VITE_PORT`（未設定なら 5173）から始めて、使用中なら自分で次のポートに移ります。バナーには実際にバインドしたポートが表示されます。詳しくは[ホットリロード](./frontend.md#ホットリロード)を参照してください。

`bun run dev` は `bun --hot` で `bin/serve.ts` からこのファイルを読み込み、`bun run start` は本番で同じファイルを読み込みます。

### サーバーの停止

`await app.stop()` は `listen()` で行ったことを元に戻します。ソケットを閉じ、`listen()` が起動して管理している Vite 開発サーバーを止め、`listen()` が登録したシグナルハンドラーを外します。

```ts
await app.listen({ port: 3333 })
// ...
await app.stop()
```

停止するときは、処理中のリクエストが終わるのを待ちます。待たずに強制的に閉じたい場合は `true` を渡してください。

```ts
await app.stop(true) // 処理中のリクエストを待たない
```

待ち時間には上限があるので、いつまでも終わらないリクエストがシャットダウンを止め続けることはありません。5 秒を過ぎると `stop()` は警告を出して待つのをやめ、残った接続はそのまま自然に閉じるのに任せます。この時点で、ソケットはすでに新しい接続を受け付けていません。上限は `GUREN_BUN_STOP_TIMEOUT_MS` で変えられます。

例外は `bun --hot` のリロードです。リロードで置き換えられる古いサーバーには 250ms（`GUREN_BUN_STOP_TIMEOUT_MS` のほうが短ければその値）しか待ち時間がなく、超えても警告は出ません。この停止は強制的に閉じるもので、しかもリロードの時点で broadcasting のソケットはすべて閉じているため、待つべき処理は残っていません。短い上限にしてあるので、WebSocket を閉じたあとの `stop()` が止まってしまうことがある Bun 1.3.x でも、リロードはすぐに終わります。

何も listen していないときに `stop()` を呼んでも、2 回続けて呼んでも、何も起こりません。そのあとの `listen()` はまっさらな状態から始まるので、1 つのプロセスの中で停止と再起動を繰り返せます。

```ts
await app.listen({ port: 0 })
await app.stop()
await app.listen({ port: 0 }) // 新しいソケット
```

`app.address` は停止中は `undefined` になり、再起動すると新しいアドレスを返します。

サーバーをいつまで動かすかをプロセスの寿命以外で決めたい場合は、`stop()` を使います。たとえば、大きなプログラムに組み込んだアプリ、リクエストを処理してから終了するスクリプト、実際のソケットを開いて後で解放する必要があるハーネスなどが当てはまります。

通常のデプロイでは要りません。プロセスマネージャーやコンテナランタイムが送る `SIGINT` と `SIGTERM`、それにプロセスの終了時には、`listen()` がすでにサーバーを片付けるようになっています。本番運用でのこのあたりの扱いは [デプロイ](./deployment.md) を参照してください。

## データベーススキーマ
- Drizzle のスキーマ定義は `db/schema.ts` に置きます。
- `config/database.ts` は、アプリの起動時に `db/migrations` の未適用のマイグレーションを適用します。開発とテストでは、起動時にシーダーも実行します。
- マイグレーションは `bunx guren make:migration` で生成し、`bun run db:migrate` で適用します。

内部の仕組みをさらに詳しく知りたい場合は、[CLI リファレンス](./cli.md) や、生成されたプロジェクト内のインラインドキュメントも参照してください。
