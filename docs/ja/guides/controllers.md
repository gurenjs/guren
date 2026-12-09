# コントローラーガイド

コントローラーは HTTP リクエストを受け取り、モデルやサービスを呼び出して、レスポンスを返します。コントローラーは `app/Http/Controllers/` に置き、フレームワークの `Controller` 基底クラスを継承します。

## コントローラーの作成

CLI でコントローラーを生成し、メソッドをいくつか書きます。

```bash
bunx guren make:controller PostsController
```

```ts
// app/Http/Controllers/PostsController.ts
import { Controller, paginate, type PaginatedPageProps } from '@guren/core'
import { Post } from '@/app/Models/Post'
import { PostResource, type PostResourceData } from '@/app/Http/Resources/PostResource'
import { ListPostsQuerySchema, PostIdParamSchema } from '@/app/Http/Validators/PostValidator'
import { pages } from '@/.guren/pages.gen'

type PostsIndexProps = PaginatedPageProps<PostResourceData>

export default class PostsController extends Controller {
  async index() {
    const { page } = this.validateQuery(ListPostsQuerySchema)
    const result = await Post.paginate({ page, perPage: 10, orderBy: ['id', 'desc'] })
    const paginator = paginate(result, { path: this.request.path ?? '/posts' })

    return this.inertia(pages.posts.Index, {
      data: result.data.map((post) => new PostResource(post).toJSON()),
      pagination: {
        meta: paginator.meta(),
        links: paginator.links(),
      },
    } satisfies PostsIndexProps)
  }

  async show() {
    const { id } = this.validateParams(PostIdParamSchema)
    const post = await Post.findOrFail(id)
    return this.inertia(pages.posts.Show, { post: new PostResource(post).toJSON() })
  }
}
```

ルートとは `routes/web.ts` でつなぎます。

```ts
import { Router } from '@guren/core'
import PostsController from '@/app/Http/Controllers/PostsController'

export function registerWebRoutes(router: Router): void {
  router.get('/posts', [PostsController, 'index'])
  router.get('/posts/:id', [PostsController, 'show'])
}
```

必要なのはこれだけです。`[Controller, 'method']` のタプルで、リクエストごとにどのクラスを生成してどのメソッドを呼ぶかが決まります。

## レスポンスの返却

よく使うレスポンスには、それぞれヘルパーが用意されています。

```ts
export default class PostsController extends Controller {
  async index() {
    const posts = await Post.all()
    return this.json(posts) // 200 JSON
  }

  async show() {
    const { id } = this.validateParams(PostIdParamSchema)
    const post = await Post.findOrFail(id)
    return this.inertia(pages.posts.Show, { post: new PostResource(post).toJSON() }) // Inertia ページ
  }

  async store() {
    const data = await this.validateBody(StorePostSchema)
    const post = await Post.create(data)
    return this.created({ post: new PostResource(post).toJSON() }) // 201 JSON
  }

  async update() {
    await Post.update({ id: 1 }, { title: 'Updated' })
    return this.redirect('/posts')       // 302 リダイレクト
  }

  async destroy() {
    await Post.delete({ id: 1 })
    return this.noContent()              // 204 空のレスポンス
  }
}
```

| ヘルパー | ステータス | 説明 |
|--------|--------|------|
| `this.json(data)` | 200 | JSON を返す |
| `this.inertia(component, props)` | 200 | Inertia のページを描画する |
| `this.view(component, props)` | 200 | サーバーで描画した HTML ページを返す（[サーバーレンダリングビュー](./views.md)） |
| `this.created(data)` | 201 | ステータス 201 で JSON を返す |
| `this.accepted(data)` | 202 | ステータス 202 で JSON を返す |
| `this.redirect(url)` | 302 | HTTP リダイレクト |
| `this.noContent()` | 204 | 空のレスポンス |

`this.inertia()` は、Inertia ページの `url` に、クエリ文字列を含むリクエストパス（例: `/posts?page=2`）を設定します。クライアント側で `usePage().url` が返すのはこの値です。別の値にしたいときだけ、`url` オプションを渡してください。

SSR のアプリでは、同じオプションに `ssr: { enabled: false }` を渡すと、そのレスポンスだけをクライアント側で描画します。

`this.json()` は第 2 引数に `ResponseInit` を、`this.redirect()` は `{ status, headers }` を受け取るので、ヘッダーやステータスを変えるだけなら専用のヘルパーは要りません。それ以外のレスポンスは、Hono のコンテキストである `this.ctx`（リクエストは `this.request`）を使い、`return this.ctx.newResponse(body, init)` で `Response` を組み立てます。

## 入力の読み取り

コントローラーは、JSON とフォームエンコードのどちらのボディも自動でパースします。

```ts
async store() {
  // 単一の入力値を読み取る（JSON ボディまたはフォームデータから）
  const title = await this.input('title')

  // クエリパラメータを読み取る（同期）
  const page = this.query('page', '1')

  // schema-first の標準入力
  const data = await this.validateBody(StorePostSchema)

  // フィールドがリクエストに存在するか確認する
  if (await this.has('email')) {
    // ...
  }
}
```

> [!TIP]
> ボディを読むメソッド（`input`、`has`、`validateBody`）はリクエストボディをパースするので `async` です。`query` メソッドは URL のパラメータを読むだけなので、同期的に値を返します。

## GET アクションでの書き込み

GET のルートには、ページの表示以外のリクエストも届きます。`HEAD` リクエスト（死活監視、リンクチェッカー、クローラー）は GET ルートのアクションを実行し、ボディだけを捨てます。Inertia のプリフェッチ（`<Link prefetch>`）は、リンクにポインタを載せた時点でページを取得します。こうしたアクションに閲覧数のカウントや最終閲覧日時の更新を書くと、誰も見ていないリクエストまで数えてしまいます。

書き込みは、リクエストの種類を確かめてから行います。

```ts
async show() {
  const post = this.model(Post)

  const prefetch = this.request.header('Purpose') === 'prefetch'
  if (this.request.method === 'GET' && !prefetch) {
    await Post.forceUpdate({ id: post.id }, { lastViewedAt: new Date() })
  }

  return this.inertia(pages.posts.Show, { post })
}
```

HEAD リクエストでは、実行されるのが GET ルートのアクションでも、`this.request.method` は `HEAD` になります。テストでは `TestApp` の `head()` で HEAD リクエストを送れます（[テスト](./testing.md#testapp)を参照）。

## バリデーション

### ルートコントラクト（推奨）

ルートに `params`、`query`、`body` のスキーマを宣言しておくと、アクションが実行される前にフレームワークがリクエストを検証し、失敗すれば 422 を返します。アクションの中で検証をやり直す必要はなく、パース済みの値を読むだけで済みます。

```ts
// routes/web.ts
router.post('/posts', { name: 'posts.store', body: StorePostSchema }, [PostsController, 'store'])

// app/Http/Controllers/PostsController.ts
export default class PostsController extends Controller {
  async store() {
    const { body } = this.validated('posts.store') // 検証済み
    const post = await Post.create(body)
    return this.redirect(`/posts/${post.id}`)
  }
}
```

`this.validated(routeName)` は、スキーマでパースした `{ params, query, body }` を返します。`guren codegen` を実行した後は、ルートコントラクトをもとに型が付きます。詳しくは[検証済み入力の読み取り](./route-contracts.md#検証済み入力の読み取り)を参照してください。

### Zod スキーマヘルパー

コントラクトの無いルートでは、コントローラーの中で `validateBody`、`validateQuery`、`validateParams` に Zod のスキーマを渡します。これらは `safeParse()` メソッドを持つスキーマ（Zod、Valibot など）なら何でも受け取り、検証に失敗すると `ValidationException`（422）を投げます。

```ts
import { Controller } from '@guren/core'
import { z } from 'zod'
import { Post } from '@/app/Models/Post'
import type { UserRecord } from '@/app/Models/User'

const PostIdParamSchema = z.object({ id: z.coerce.number().int().positive() })
const StorePostSchema = z.object({ title: z.string().min(1), content: z.string().min(10) })
const PageQuerySchema = z.object({ page: z.coerce.number().int().min(1).default(1) })

export default class PostsController extends Controller {
  async index() {
    const { page } = this.validateQuery(PageQuerySchema) // 422 をスロー
    const result = await Post.paginate({ page, perPage: 10 })
    const paginator = paginate(result, { path: this.request.path ?? '/posts' })
    return this.inertia(pages.posts.Index, {
      data: result.data.map((post) => new PostResource(post).toJSON()),
      pagination: {
        meta: paginator.meta(),
        links: paginator.links(),
      },
    })
  }

  async show() {
    const { id } = this.validateParams(PostIdParamSchema) // 422 をスロー
    const post = await Post.findOrFail(id) // 404 をスロー
    return this.inertia(pages.posts.Show, { post: new PostResource(post).toJSON() })
  }

  async store() {
    const data = await this.validateBody(StorePostSchema)     // 422 をスロー
    const user = await this.auth.userOrFail<UserRecord>()     // 401 をスロー
    const post = await Post.create(data, { set: { authorId: user.id } })
    return this.redirect('/posts')
  }
}
```

| ヘルパー | 入力元 | 非同期 |
|--------|--------|--------|
| `this.validateBody(schema)` | リクエストボディ（JSON / フォーム） | はい |
| `this.validateQuery(schema)` | URL クエリパラメータ | いいえ |
| `this.validateParams(schema)` | ルートパラメータ（`:id` など） | いいえ |

3 つとも、失敗すると `ValidationException`（HTTP 422）を投げます。この例外は `ExceptionHandler` が自動でレスポンスに変換します。

## 依存性注入

キャッシュやイベント、メールなどのサービスを使うコントローラーでは、`static inject` で宣言しておくと、Guren がコンテナから解決して渡します。

```ts
import { Controller } from '@guren/core'
import type { CacheManager, EventManager } from '@guren/core'
import { Post } from '@/app/Models/Post'

export default class PostsController extends Controller {
  static inject = ['cache', 'events'] as const

  constructor(
    private cache: CacheManager,
    private events: EventManager,
  ) {
    super()
  }

  async index() {
    const cached = await this.cache.get('posts:all')
    if (cached) return this.json(cached)

    const posts = await Post.all()
    await this.cache.put('posts:all', posts, 300)
    return this.json(posts)
  }
}
```

`inject` に `as const` を付けると、型の情報が失われません。配列の各文字列は、サービスコンテナに登録したキーに対応します。

## リソースコントローラー

`router.resource('/posts', PostsController)` は、RESTful な 7 つのルート（`index`、`create`、`store`、`show`、`edit`、`update`、`destroy`）を登録します。コントローラーに無いアクションのルートは登録されません。各ルートのパスと名前、`only` と `except` のオプションは[リソースルート](./routing.md#リソースルート)を参照してください。

## メソッド間でのデータ共有

コントローラーはリクエストごとに生成されるので、あるメソッドでインスタンスのフィールドに値を入れ、別のヘルパーメソッドでそれを使い回せます。ログイン中のユーザー情報のように全ページで使うデータは、Inertia の共有プロパティかミドルウェアで渡してください。

## Inertia 共有プロパティ

`shareInertiaProps()` を使うと、アプリケーション全体で使うデータをすべての Inertia レスポンスに含められます。呼び出す場所は、サービスプロバイダー（`bunx guren make:provider` で生成）の `boot()` が適しています。

```ts
// app/Providers/AppInfoProvider.ts
import { ServiceProvider, shareInertiaProps } from '@guren/core'

export default class AppInfoProvider extends ServiceProvider {
  boot(): void {
    shareInertiaProps(() => ({
      appVersion: process.env.APP_VERSION || 'dev',
    }), this.container)
  }
}
```

渡した props は、先に登録されたリゾルバーの props に重ねてマージされます。そのため、複数のプロバイダーがそれぞれ共有 props を追加しても、互いの値を消してしまうことはありません。

`this.container` を渡すと、その props はそのアプリケーションの中だけで使われます。省略するとプロセス全体で共有されるので、同じプロセスで起動した 2 つ目のアプリケーション（テストスイートや、起動済みのまま再利用されるサーバーレス環境）にも渡ってしまいます。

> [!NOTE]
> 次の 2 つは最初から共有されています。`createApp({ i18n })` で作ったアプリでは、リクエストのロケールと翻訳カタログが共有されます（[i18nガイド](./i18n.md)を参照）。ログイン中のユーザーは、`bunx guren add auth` が生成する `AuthProvider` が `auth.user` として共有します（[認証ガイド](./authentication.md)を参照）。

export されている `InertiaSharedProps` インターフェースを拡張しておくと、コントローラーでも React ページでも共有プロパティに型が付きます。

```ts
// types/inertia.d.ts
import type { UserRecord } from '@/app/Models/User'

declare module '@guren/core' {
  interface InertiaSharedProps {
    auth: { user: UserRecord | null }
  }
}
```

コンポーネントの props の型が必要なときは、`InferInertiaProps<ReturnType<Controller['action']>>` を使うと、アクションが渡す props と共有プロパティの両方を含む型が得られます。

## コントローラーのテスト

`TestApp` はアプリを軽量に起動するので、アサーションをメソッドチェーンでつないで HTTP レベルのテストを書けます。

```ts
import { TestApp } from '@guren/testing'

const app = await TestApp.create()

// 基本的なリクエストのアサーション
await app.get('/posts').assertOk()
await app.post('/posts', { title: 'New' }).assertStatus(201)

// 認証済みのリクエスト
await app.actingAs(user).get('/dashboard').assertOk()

// JSON の構造のアサーション
await app.get('/api/posts')
  .assertOk()
  .assertJsonCount(5, 'data')
  .assertJsonPath('data.0.title', 'Hello')
```

アプリを起動せず、モデルをモックして 1 つのアクションだけをテストする方法は、[アプリを使わずにコントローラーをテストする](./testing.md#アプリを使わずにコントローラーをテストするvitest)を参照してください。

> [!TIP]
> ビジネスロジックをモデルやサービスに任せれば、コントローラーは小さく保てます。コントローラーは、アプリケーションの各部分を呼び出してつなぐ層として扱ってください。
