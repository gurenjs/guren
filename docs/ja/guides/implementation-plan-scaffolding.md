# 計画からコードとテストを生成する

`plan:next` は、`scaffold` と `tests` のステップを `plan:scaffold` で書くよう指示します。`plan:scaffold` は、承認済みの計画からコードとテストの雛形を書き出します。このページでは、書き出すもの、残しておくもの、拒否する場合を説明します。前後の流れは[実装計画](./implementation-plans.md)に、`planned` や `wired` といった要素の状態は[進捗を読む](./implementation-plans.md#進捗を読む-planstatus)にあります。

## scaffold ステップ: `plan:scaffold`

新しいモデルを追加するタスクは `scaffold` ステップから始まり、`plan:next` がそのステップを書くコマンドを示します。

```text
Next: task/entity/model.comment/scaffold
  task: entity Comment (task/entity/model.comment)
  verify: codegen → typecheck

Write this step with `bunx guren plan:scaffold docs/plans/comments/plan.json --step task/entity/model.comment/scaffold`, not by hand.
  It writes each added model (table and class), its validators and resources, each policy with a provider registering it, each added controller with its actions as stubs, the routes to them in a file of their own that the http step mounts, and the side-effect classes: model.comment, column.comment.id, column.comment.body, column.comment.postId, column.comment.createdAt, validator.comment, controller.comments, action.comments.store, action.comments.destroy, route.comments.store, route.comments.destroy, resource.comment, policy.comment
```

```bash
bunx guren plan:scaffold docs/plans/comments/plan.json --step task/entity/model.comment/scaffold
```

このコマンドは、追加する各モデルのテーブルを、スキーマの方言に合わせて `db/schema.ts` に追記します。テーブルには、計画でカラムに書いたオプションがすべて反映されます。型、null 許容、`unique`、`index`、`default`、`columnName`、`withTimezone`、精度とスケール、主キー、外部キーとその `onDelete` に加えて、モデルの複数カラムのインデックスも入ります。

```typescript
export const comments = pgTable('comments', {
  id: serial('id').primaryKey(),
  body: text('body').notNull(),
  postId: integer('post_id').notNull().references(() => posts.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('comments_post_id_index').on(table.postId),
])
```

`app/Models/Comment.ts` には、計画の `fillable` とリレーションが書かれます。計画の `fillable` が空なら `fillable: []` と書かれるので、`create()` は data のキーをすべて拒みます。どの列も `Comment.create({}, { set: { … } })` のように `set` で渡すことになります。

ただし `id` は例外で、`create()` は data から取り除き、`set` に入れると拒否します。データベースが埋めない `id` (既定値のない `uuid` など) をサーバー側で決めるときは、リクエストを展開せずに列を一つずつ指定して `forceCreate()` で書きます。

リレーションのキーは、計画に書かれた外部キーから決まります。キーや相手がまだ存在しないリレーションは書かずに一覧で示すので、それがそろうステップで追加してください。次のタスクで追加する子への `hasMany` のように、後のタスクの作業を待つリレーションでは、一覧にその作業を受け持つステップ (後のタスクの `data` ステップか、その一部) が出ます。リレーションはそのステップで、待っている先のモデルの性質として判定され、宣言したモデルのファイルに書かれます。`plan:next` も、そのステップの下に並べます。それ以外の理由で書かれなかったリレーションがあると、追加するまで `plan:status` はそのモデルを `drifted` と読みます。

後のタスクの作業を待っているリレーション (次のタスクで追加する子への `hasMany` など) については、その作業を受け持つステップ (後のタスクの `data` ステップか、その分割の 1 つ) が一覧に示されます。そのリレーションは、待っている先のモデルの性質としてそのステップで判定され、宣言する側のモデルのファイルに書きます。`plan:next` も、そのステップでこのリレーションを挙げます。それ以外のリレーションを書かずにおくと、追加するまで `plan:status` はそのモデルを `drifted` と判定します。

ステップの validator は、タスクのモデルの名前を付けた 1 つのファイル `app/Http/Validators/CommentValidator.ts` にまとめて書かれ、validator ごとにスキーマが 1 つ export されます。各フィールドは、計画の型、`required`、ルール (`min`、`max`、`email`、`url`、`uuid`) から、`plan:status` が読み返せる形で書かれます。

```typescript
import { z } from 'zod'

export const CommentPayloadSchema = z.object({
  body: z.string().min(1).max(2000),
})
```

`min` のルールも形式も計画されていない必須の `string` や `text` のフィールドには、`.min(1)` も付きます。フォームの空欄は `""` として届き、`z.string()` だけではそれを受け付けてしまうためです。この下限は空文字を拒むだけなので、空白や改行だけの値は通ります。目に見える文字を必須にしたいときは、そのルールを計画に書いてください。`http` ステップで実装するルールとして一覧に示されます。空文字を許すには、計画に `min 0` を書きます。GET フォームの空欄も `""` で届くので、`query` や `params` に使う validator でも同じです。

アクションが `query` や `params` に使う validator では、数値と真偽値を `z.coerce.number()` と `z.stringbool()` で書きます。これらの値は文字列として届くためです。文章で書かれたルールや、フィールドの型に合わないルール (真偽値に対する上限など) は書かずに、レポートに一覧で示します。

このステップでモデルを追加する Resource は、計画のペイロード型を持つ `Resource` のサブクラスとして書かれます。このペイロード型は、`guren codegen` が `data.gen.ts` を作るときに読みます。カラムから読み返せる値がすべて計画の型に収まるフィールドには、カラムの値をそのまま使います。計画で `string` とした日時のカラムは `toISOString()` で文字列にし、JSON のカラムは計画の型にキャストします。それ以外のフィールドでは、対応付けるまで例外を投げるスタブを呼び、レポートに一覧で示します。

```typescript
export class CommentResource extends Resource<CommentRecord, CommentResourceData> {
  toArray(): CommentResourceData {
    return {
      id: this.resource.id,
      body: this.resource.body,
      createdAt: this.resource.createdAt.toISOString(),
    }
  }
}
```

Policy には、計画の ability ごとにメソッドが 1 つ書かれます。どのメソッドもルールを書くまでは `false` を返し、計画のルールはメソッドのコメントに残ります。`app/Providers/CommentPolicyProvider.ts` が `boot()` でその Policy をゲートに登録し、コマンドはこのプロバイダーを `src/app.ts` の `createApp({ providers })` に追加します。`plan:status` は Policy を ability で判定し、登録までは読まないので、Policy は `present` になれば完了です。

ステップで追加するコントローラーには、計画したアクションだけが書かれます。各アクションは、計画の validator で `params` と `query` を検証し、計画の Policy の ability で認可し、`body` を検証してから 501 を返します。そのため Policy が拒否した呼び出しは、何を送っても 403 になります。

```typescript
export default class CommentController extends Controller {
  // Planned response: a redirect to /posts/:postId
  // Rule: The comment's author is the signed-in user.
  // postId is not fillable: write it with Comment.create(data, { set: { postId } }) (RFC 0031)
  async store(): Promise<Response> {
    await this.validateBody(CommentPayloadSchema)
    throw HttpException.notImplemented('CommentController.store is planned and not written yet')
  }

  // Planned response: a redirect to /posts/:postId
  async destroy(): Promise<Response> {
    const comment = this.model(Comment)
    await this.authorize('delete', [Comment, comment])
    throw HttpException.notImplemented('CommentController.destroy is planned and not written yet')
  }
}
```

ability は、レコードに対して `[Model, record]` の形で確認します。ORM のレコードはクラスを持たないので、ゲートがそこから Policy を探せないためです。

レコードなしで確認する `viewAny` と `create` 以外の ability で、アクションへのルートがすべて Policy のモデルのレコードを 1 つバインドしている場合、スタブは `this.model()` でそのレコードを取り出してタプルを渡します。そうでない場合はクラスだけを渡し、レコード単位の ability (`view`、`update`、`delete` など) であれば、レコードを読み込んだあとで渡すべきタプルをアクションの上のコメントに示します。

`POST` ルートで本文を受け取るアクションでは、同じコメントに、計画で追加するモデルの `fillable` に含まれない外部キーを並べます。`create()` は data にそれらが含まれていると拒否するので、`set` で渡します (RFC 0031)。追加するモデルの `fillable` が空の計画では、`create()` が data のキーをすべて拒みます。そのため、`POST` ルートが届くアクションには本文の有無にかかわらず、データベースが埋める主キーを除いて、モデルが書く列をすべて並べます。その列に `id` が含まれるときは、`set` の代わりに `forceCreate()` を示します。

検証には `validated('comments.store')` ではなく `validateBody()` を使います。`validated()` の型は生成されたルート名から決まりますが、`http` ステップでマウントするまでルートは登録されないためです。

レスポンスも書きません。`plan:status` は名前を読み取れるレスポンス (Resource、ページ、リダイレクト) を実装済みと数えるので、スタブがそれを書くと完了したように見えてしまいます。各アクションのレスポンスは、書き残したものとしてレポートに並びます。

これらのアクションへのルートは、専用のファイル `routes/comments.ts` に書かれます。メソッド、パス、名前、契約のスキーマ、バインディング、`auth` ミドルウェア、`.agent()` のメタデータは計画のとおりです。

```typescript
export function registerCommentRoutes(router: Router): void {
  const authRouter = router.aliasMiddleware('auth', requireAuthenticated({ redirectTo: '/login' }))
  authRouter.post('/posts/:postId/comments', { name: 'comments.store', body: CommentPayloadSchema, bind: { postId: Post } }, [CommentController, 'store']).middleware('auth')
  authRouter.delete('/comments/:id', { name: 'comments.destroy', bind: { id: Comment } }, [CommentController, 'destroy']).middleware('auth')
}
```

このファイルはまだどこからも呼ばれていないので、ルートは登録されず、`planned` と判定されます。ここでルートをマウントしてしまうと、`tests` ステップより前に 401 や 422 を返すことがあり、すでに通る振る舞いがあるとそのステップは失敗します。

付けるミドルウェアは `auth` だけです。計画にほかのミドルウェア名があれば一覧で示し、アプリケーションがその名前に割り当てたハンドラーを知っている `http` ステップに任せます。

計画が承認済みでまだ閉じておらず、その `http` ステップが未検証のあいだは、`guren check` はマウントされていないこのファイルを参考扱いの警告 (advisory) として報告します。そのため、途中のステップで `guren gate` が止まることはありません。そのステップが検証されるか計画が閉じたあとは、マウントされていないファイルはふたたび通常の警告になります。

ステップで追加するジョブ、イベント、リスナー、メール、通知は、対応する `make:*` コマンドと同じ形で、計画のクラス名を使って書かれます。`triggeredBy` がプロジェクトのルートにあるイベントを指していて、そのイベントがステップのあとに存在するなら、リスナーは `make:listener --event` と同じ形で書かれます。イベントを import し、`static event` に宣言する形です。`static event` だけでは登録にならないので、登録はレポートに一覧で示します。import できなかったイベントも同じく示します。`app/Events/<Name>` にそのクラスを名前付きで export するファイルがないもの、モジュールにあるもの、リスナーのファイルで同じ名前が使われているものが該当します。ステップに入ったモジュールの副作用は、ステップ全体を断るのではなく、理由を添えて書かずに残します。副作用の `triggeredBy` に名前が挙がっているアクションには、そのことをコメントで書きます。`plan:status` はアクション自身の本体にある呼び出ししか読まないためです。`plan:status` はこれらを `present` と判定します。`wired` になるのは何かがディスパッチ、登録、送信したあとで、それは `http` ステップの作業です。

`docs/entities/Comment.md` がすでにあれば、コントローラーとルートのファイルに `@docs docs/entities/Comment.md` を書きます。まだないドキュメントを指すタグは `guren check` で失敗するので、その場合は書きません。

このコマンドは codegen もマイグレーションも実行しません。codegen と型検査は `plan:verify` が、マイグレーションの生成は `data` ステップが受け持ちます。

拒否するかどうかは、すべて最初の書き込みより前に判定します。拒否されるのは次の場合です。

- 下書き、またはどの承認にも記録されていない計画
- `scaffold` と `tests` 以外のステップ (そのタスクの scaffold ステップを示します)、または `plan:next` が印を付けていないステップ
- モジュールに属するモデル、validator、Resource、Policy、コントローラー (書き込み先はプロジェクトのルートだけです) と、API 専用のアプリケーション
- MySQL で `text` か `json` のカラムに付けたキー (主キー、`unique`、インデックス、MySQL がインデックスを作る外部キー)。drizzle-kit が拒否し、MySQL もプレフィックス長のないキーを受け付けません (カラムを `string` にするか、キーを外してください)。値が `null` の `default` も拒否されます
- 名前が `Resource` で終わらない Resource (`guren codegen` が見つけられないため)、`Policy` 自身のメンバー (`before`、`allow`、`deny`) と同じ名前の ability、`Controller` のメンバー (`redirect`、`json`) と同じ名前のアクション
- 登録できない Policy プロバイダー。`src/app.ts` も `app.ts` もない場合、書き換えられる `createApp()` の呼び出しがない場合、すでに登録されている場合が該当します
- すでに存在する書き込み先。モデルのファイルやクラス、スキーマの export、いずれかのアプリケーションルートにあるテーブル名、作成するファイル、ほかの validator ファイルが export している validator 名、同じ名前の Resource、Policy、コントローラー、副作用のクラスが対象です

scaffold 済みのステップでもう一度実行すると、ファイルがすでにあるので同じように拒否されます。その場合はステップを検証してください。`--json` を付けると、作ったファイル、追記したテーブル、登録したプロバイダー、マウントせずに残したルートのファイルとそれをマウントするステップ、書いた要素、残した要素、スタブにしたものや書かなかったもの、書かなかったリレーションが出力されます。

## ルートのマウント: `plan:scaffold --mount`

scaffold が書いたルートを持つ `http` ステップでは、最初にそのルートをマウントします。実行するコマンドは `plan:next` が示します。

```text
Mount the routes the scaffold step wrote first, with `bunx guren plan:scaffold docs/plans/comments/plan.json --step task/entity/model.comment/http --mount`, not by hand: it calls routes/comments.ts from the entry registrar.
  Written as stubs by plan:scaffold, to finish: validator.comment, controller.comments, action.comments.store, action.comments.destroy, route.comments.store, route.comments.destroy, resource.comment, policy.comment. Each action validates and authorizes as planned and answers 501; write its body and response.
```

このコマンドは `registerCommentRoutes` を `routes/web.ts` に import し、そこの registrar の先頭で呼び出します。先頭で呼ぶので、エントリーで設定した `auth` の別名が、ルートのファイルでの設定より優先されます。

マウントしたルートは、エントリー自身のルートより先に登録されます。そのため、`/posts/:id` のようにパラメーターを含む scaffold のパスが、`/posts/create` のようなエントリーのルートを覆ってしまうことがあります。パスが重なる場合は順序を確かめてください。

マウントすると、`plan:status` はルートとそのアクションを `wired` と判定し、それらが使う validator も `wired` になります。残る作業は、各アクションの本体とレスポンス、そして scaffold がスタブにしたものや書かなかったものです。

次の場合は、何も書かずに拒否します。下書きやどの承認にも記録されていない計画、`plan:next` が印を付けていないステップ、scaffold したルートを持たないステップ (持っているステップを示します)、存在しないルートのファイルや registrar を export しなくなったファイル、`routes/web.ts` のないアプリケーション、registrar と同じ名前で別のものを import しているエントリー、すでにマウントされたファイルです。エントリーが直接呼んでいる場合も、別のルートのファイルが呼んでいる場合も、マウント済みとみなします。

## Provider と環境変数: `plan:scaffold --entries`

計画の [Provider と環境変数](./implementation-plan-format.md#provider-と-config) は `http` ステップに入り、どのタスクの意図も受け持っていなければ `task/foundation` の `http` ステップになります。そのステップの時点でタスクのコマンドは実行済みで、`guren add queue` のようなコマンドは、そのコマンドが使う Provider とキーも一緒に書いています。追加する Provider やキーのうちまだないものをそのステップが持っていれば、`plan:next` が書き込むコマンドを示します。

```text
Write the providers and env keys the plan adds that the task's commands did not, with `bunx guren plan:scaffold docs/plans/jobs/plan.json --step task/foundation/http --entries`, not by hand.
  Each provider as an empty shell under app/Providers/, registered in createApp(): provider.reports. Write its register() and boot() after.
  Each key declared in config/env.ts as the plan states it, and listed in .env.example: env.reportsBucket.
```

書くのは足りないものだけです。

- `app/Providers/<className>.ts` がまだない Provider は、`guren make:provider` が書くのと同じ空のクラスとして書き、`src/app.ts` の `createApp({ providers })` に足します。`plan:status` はすぐに `wired`(登録済み) と判定するので、残る作業は `register()` と `boot()` を書くことです。
- `config/env.ts` がまだ宣言していないキーは、`guren plugin` がマニフェストのキーを宣言するのと同じ形で `defineEnv({ … })` のリテラルに足し、`Env` を `@guren/core` から import します。`.env.example` にも追記し、`.env` には触れません。
- ファイルがある Provider と、ファイルが宣言しているキーは、コマンドか手で書かれたものとしてそのまま残します。計画との比較は `plan:status` が行います。
- `plan:status` と `guren change:lane` が書いたとおりに読めないものは書かずに残し、手で書くよう報告します。`config/env.ts` がない場合、その `defineEnv()` のリテラルを全体として読めない場合やそこだけを変えて足せない場合のキーと、登録先のエントリーがない場合やエントリーが登録済みと読めない場合 (`providers` のキーが 2 つになる場合など) の Provider が対象です。クラス名にできない名前の Provider と、大文字と小文字だけが違う 2 つの Provider も残します。
- config の項目は書きません。config の定義は中身がキーごとに異なり、インストールするコマンド (`add queue` や `add storage` など) が `config/<name>.ts` を書いて登録するからです。

次の場合は、何も書かずに拒否します。下書きやどの承認にも記録されていない計画、`plan:next` が印を付けていないステップ、追加する Provider・キー・config の項目を持たないステップ (持っているステップを示します)、書くものが残っていないステップです。最後の条件があるので、2 回目の実行も拒否されます。そのあと `guren change:lane` はキーを `env-added`、登録を `provider-added` として読み、計画が宣言していればそれぞれ `low` に下げます。Provider のファイル自体は `medium` のままです。

## テストの雛形: tests ステップの `plan:scaffold`

`tests` ステップも同じコマンドで書きます。`plan:scaffold <plan> --step <task>/tests` を実行すると、`tests/plans/<plan>/<collection>.test.ts` が 1 つ書かれます (comments の計画なら `tests/plans/comments/comments.test.ts`)。中身は、ステップの振る舞いごとに 1 つずつの `TestApp` テストです。

```ts
test('[AC-comments-1] A signed-in user can comment on a post.', async () => {
  given('a post exists')
  const actor = given<object>('the actor: user')
  const postId = given<number | string>('the :postId parameter')
  await (await client(actor)).post(`/posts/${postId}/comments`, { body: 'Nice post' }).assertStatus(303)
  expect(await Comment.where({ body: 'Nice post' }).first()).not.toBeNull()
})
```

- タイトルは振る舞いの id で始まり、`plan:verify` はこの id でファイルを選びます。計画の文中にある角括弧は丸括弧に置き換えて書くので、ファイルがほかの id を含むことはありません。
- リクエストは、ルートが示すものを書きます。メソッド、パラメーターをセグメント全体の埋め込みにしたパス、ボディ (`GET` ならクエリ文字列) にした `input` です。
- 期待値は計画に書かれたものを使います。`status`、`redirect` (ルートと共通のパラメーターにはルートの値を使います)、`inertia` (JSON を求めるリクエストにして、Inertia のバージョン確認を通さずにページを受け取ります)、`errors` (JSON のボディから読みます)、`database` の行を書きます。行の確認はモデルを通したクエリで、ルートにモデルがあり、計画のカラムの型と比べられる値のときに書きます。行の準備と後片付けは、実装する側の作業です。ほかのテストが残した行があると、実装とは関係なく期待値が通ったり失敗したりします。
- 計画に文章で書いた前提、準備した行を指さないアクター、準備した行から書けないパスのパラメーターは、呼ぶと例外を投げる `given()` の呼び出しになります。雛形に書けない期待値は、同じく例外を投げる `unwritten()` の呼び出しになります。期待する 404 も同じ扱いです。まだないルートも 404 を返すからです。どれもレポートと出力に一覧で示します。
- 振る舞いが準備する行（`seed`）は、リクエストの前に書いた順で挿入します。ルートのモデルで `const post = await Post.forceCreate({ title: 'First' })` と書き、参照は前の行の列（`postId: post.id`）にします。値は、属性を読み出したときの型のリテラルで書きます。型は計画の列の型か、`db/schema.ts` の builder とその `mode` から読むので、`Date` として読み出す時刻は `new Date('…')` になります。型が読めない値、その型のリテラルでない値、null を取ると分かっていない列への `null` は、値の位置に `unwritten()` を書きます。型の違う列や null になりうる列への参照も同じです。挿入に必要なのに seed が書いていない属性も `unwritten()` にします。これは既定値のない `NOT NULL` の列で、追加するモデルは計画から、ほかは `db/schema.ts` から読み、既存のモデルでは `optionalOnCreate` と `requireOnCreate` を反映します。`app/Models/<Name>` にまだファイルがないモデルの行、表や作成オプションが読めないモデルの行は `given()` の呼び出しのまま残ります。MySQL では挿入が行を返さないので、後の行やサインインが読む行も `given()` のままです。パスのパラメーターは、どの行を指すかが計画だけで決まるときに、`` `/posts/${post.id}/comments` `` のように準備した行から書きます。条件は 3 つあります。ルートの `bind` がそのモデルをそのパラメーターだけに結び付けていること、振る舞いがそのモデルの行をちょうど 1 つ準備していること、`bind` の `key`（書いていなければ `id`）を、パスのセグメントに収まる数値か文字列として挿入が返すことです。ほかの場合は `given()` のままで、MySQL では必ずそうなります。その 1 行がアクターの行であるときも `given()` を残します。サインインのために準備した行だけでは、誰のレコードへのリクエストかが決まらないからです。変数に入れるのは何かが読む行だけで、テストファイルが使う変数名やグローバルと同じ名前の行は、名前に `Row` を足します。
- 主キー、unique な列、unique なインデックスの列すべてに固定の値を書く行は、レポートとファイルの冒頭に名前を出します。主キーと unique な列は、追加するモデルは計画から、ほかは `db/schema.ts` から読みます。ファイルはデータベースを戻さないので、あるケースが挿入した行はそのまま残ります。同じ値を準備する次のケースや次の実行は、リクエストより前の挿入で失敗します。`tests:fail` の後に続く `tests` の実行も同じです。ケースごとにテスト用のデータベースを戻すか、その行を自分で消してください。`config/database.ts` の `resetDatabase()` は、表をすべて削除してからマイグレーションをやり直します。`bun test` のとき、SQLite のスターターは `TEST_DATABASE_URL`（空なら `./data/guren.test.db`）を読みますが、PostgreSQL と MySQL のスターターは `DATABASE_URL` を読みます。そのため、後者では呼ぶ前にテスト専用のデータベースを用意してください。
- 期待する副作用（`expect.sideEffects`）は、リクエストの前に用意した偽物で確かめます。まず `const http = await client(actor)` でクライアントを用意し、CSRF のリクエストが数えられないようにします。そのあと `using events = (await ready()).fakeEvents()` を書き、`http` でリクエストして、`events.assertDispatched(CommentPosted)` を書く形です。ジョブは `fakeQueue()`、通知は `fakeNotifications()` で確かめます。`times` は `…Times` のアサーションに、`0` は `assertNot…` のアサーションになります。クラスは、`app/Events/<Name>`、`app/Jobs/<Name>`、`app/Notifications/<Name>` にあってそのクラスを名前付きで export するファイルから import します。そのファイルがまだないもの、モジュールにあるもの、テストファイルで同じ名前が使われているものは、`unwritten()` の呼び出しのまま残ります。イベントやジョブの先で送られる副作用も、テストがその種類を偽物にしているなら残ります。偽物はどのイベントのリスナーも、どのジョブも動かさないためです。
- コンソールコマンドを実行する振る舞いでは、リクエストの代わりに `const kernel = await consoleKernel()` と `await (await ready()).console(kernel, 'posts:scheduled')` を書きます。カーネルは偽物を用意する前に読み込むので、`src/console.ts` の読み込みで起きた副作用はコマンドの分として数えられません。終了コードか並び順を期待する場合は、結果を `const result` に受けてから、`expect.exitCode` を `result.assertExitCode(0)` に、`expect.order` を計画の並び順を渡す `assertOrdered()` にします。行と副作用は、リクエストのときと同じように書きます。`consoleKernel()` は、アプリケーションが起動してから `src/console.ts` の `kernel` を import します。そのため起動に失敗しても、各テストはその失敗を報告します。モジュールにあるコマンド、別のタスクが生成するコマンド、`src/console.ts` が解析できないか `kernel` を export していないアプリケーションでは、`unwritten()` の呼び出しのまま残ります。
- ルートの `expect.order` は、`.assertOrdered({ rows: { json: 'data' }, by: [{ key: 'id', direction: 'asc' }] })` としてリクエストにつなげて書きます。`plan:verify` はこの形で、並び順をそのリクエストに結び付けます。
- `expect.rows` の各エントリーは、`.assertRows({ rows: { prop: 'comments' }, missing: { body: 'Spam' } })` として、リクエストか `console()` の結果に `.assertOrdered()` より前で 1 つずつ書きます。失敗したときに、並びより先にどの行があるかが分かるようにするためです。
- `ready()` は `src/app.ts` を import し、`TestApp.fromApp()` で一度だけ起動します。ファイルの `beforeAll` がこれを呼ぶので、行の作成や削除のために追加した `beforeEach` より先に ORM が設定されます。Bun のフックの既定の制限時間は 5 秒ですが、起動は 120 秒まで待ちます。起動に失敗しても `beforeAll` では例外を投げずに出力するだけなので、追加したフックの内容に関係なく、`plan:verify` はステップを `blocked` と記録します。そして `ready()` か `client()` を呼んだテストが、それぞれその失敗を理由に名前付きで失敗します。自分で追加するフックは `await ready()` から始めてください。そうすれば、各テストが報告するのはデータベースのエラーではなく起動の失敗になります。
- `client()` は起動済みのアプリケーションを返し、アクターを渡すとそのアクターとして振る舞います。アプリケーションが CSRF をマウントしていれば、`withCsrf()` で準備します。`cookie: false` で CSRF をマウントしたアプリケーションには対応していません。
- アクターが準備した行の名前なら、ルートが求めるかどうかにかかわらず、その行でサインインします。`guest` と、`unauthenticated` の振る舞いのアクターはサインインしません。ほかのアクターは `given()` の呼び出しになります。アクターが `user` の場合と、`auth` か `auth:*` のミドルウェア、Policy、`forbidden` の振る舞いがある場合は、サインイン済みのユーザーを書いてください。それ以外のルートで別の名前の役割を使うと `given<object | undefined>('the actor: author (undefined requests as a guest)')` と書かれるので、ユーザーか、訪問者のようにサインインしていない役割なら `undefined` に置き換えます。計画でその役割を `guest` と書いておけば、この呼び出しは出ません。

実装する前は、どのテストも `given()` の呼び出し、まだマウントされていないルート、タスクの `commands` ステップまでカーネルにないコマンドのどれかで失敗します。skip されるテストはないので、`tests:fail` の条件どおりにステップを検証できます。アプリケーションが起動しない場合は、どのテストもルートに届いていないので、`plan:verify` はステップを `blocked` と記録します。

コードを書く前に通ってしまうテストもあり、そのときは `tests:fail` でステップが失敗します。残る準備がなく（`given` が空で、seed があれば雛形がその挿入をすべて書け、パスのパラメーターもそこから書ける）、ルートがすでにあるか前のタスクがマウントする振る舞いは、レポートに一覧で示します。サインインの要らないルートでアクターを選ぶことは、準備に数えません。同じ振る舞いは、承認の前に `plan:render` も警告しています。新しいルートのパスに既存のルートがすでに応答してしまう振る舞いは、どこにも一覧に出ません。計画が `"alreadyHolds": true` を付けた振る舞いには失敗を求めないので、そのテストは通るように書いてください。

`given()` と `unwritten()` の呼び出しは、それぞれが示す前提やアサーションに置き換えてください。テストを `test.skip` や `test.todo` に変えないでください。skip したケースは実行したことにならず、ステップはそこで失敗します。後のステップも同じファイルを実行して通ることを求めるので、タイトルの id と、リクエストや `console()` の呼び出しは残してください。

`plan:verify` は id でファイルを選ぶので、1 つの振る舞いは 1 つのファイルにだけ置く必要があります。そのため、テストファイルがすでに持っている振る舞いには手を付けません。改訂で振る舞いが増えたステップに対しては、増えた振る舞いだけを書きます。書き先は、タスクのファイルが無ければそのファイル、あれば空いている `<collection>-2.test.ts`、`-3` と続く最初のファイルです。手を付けなかった振る舞いはレポートに出ます。このようなステップでは、`plan:next` がこのコマンドを示します。

次の場合は、何も書かずに拒否します。下書きや承認のない計画、`plan:next` が印を付けていないステップ、どの振る舞いもすでにテストファイルが持っているステップ (再実行した場合)、ほかの振る舞いの id を含むリクエストのボディや期待値、起動できる default export が `src/app.ts` にも `app.ts` にもないアプリケーションです。

API 専用のアプリケーションには `scaffold` ステップはありませんが、`tests` ステップはほかと同じようにあり、雛形も書けます。

制約付きのルートパラメーター (`:id{[0-9]+}`) は、静的な読み取りでは判断しきれません。実行時の値が制約を満たすとは限らないので、そのリクエストはルートに届くとは判断せず、不確かなものとして扱います。
