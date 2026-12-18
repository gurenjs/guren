# 実装計画の書き方

このページでは、計画のファイルそのもの（セクション、要素の id と change、受け入れ振る舞い、質問、コマンド）を説明します。計画を描画し、承認し、実装する流れは[実装計画](./implementation-plans.md)にあり、このページで使う言葉（要素、振る舞い、ステップ）はその[用語](./implementation-plans.md#用語)の表で定義しています。

## ドキュメントの構成

| フィールド | 中身 |
|---|---|
| `planVersion` | `8`。アクションの `noBody` も `authorization.anyUser` も持たない計画は `7` のまま、さらに振る舞いの `seed` を持たない計画は `6` のまま、さらに `expect.rows` も `stamps` も持たない計画は `5` のまま、さらに `screens` を持たない計画は `4` のまま、さらに振る舞いの `command`、`expect.exitCode`、`expect.order` のどれも持たない計画は `3` のまま、さらに `triggeredBy`、フローの `event` ノード、`expect.sideEffects` のどれも持たない計画は `2` のまま、さらに `providers`、`config`、`env`、`navigation` も持たない計画は `1` のままでかまいません |
| `title`、`summary`、`locale` | 計画の題と要約、本文の言語 (`en`、`ja`。ビューのラベルは除く) |
| `scope` | `goals` と `nonGoals` |
| `assumptions`、`questions` | 指示なしに決めたことと、決めきれなかったこと |
| `models`、`validators`、`controllers`、`routes`、`views`、`resources`、`policies`、`sideEffects` | 設計の本体。要素の種類ごとに 1 セクション |
| `providers`、`config` | 変更が `createApp()` に登録するもの([Provider と config](#provider-と-config) を参照) |
| `env` | 変更が宣言する環境変数([環境変数](#環境変数) を参照) |
| `navigation` | 変更が足す、変える、外すレイアウトのリンク([ナビゲーションのエントリー](#ナビゲーションのエントリー) を参照) |
| `flows` | 計画で足すものの中を、リクエストがどう流れるか。ノードとエッジで書く |
| `screens` | `first` にすると、計画が足す画面をバックエンドより先に作る（[画面先行](#画面先行) を参照） |
| `commands` | 変更の前に実行しておく `guren add attachments` などのコマンド |
| `tasks` | スライスごとに達成すべきことと、その受け入れ振る舞い |
| `hints` | `task/entity/model.tag before task/entity/model.comment` のような、順序についての助言 |
| `baseline` | `plan:approve` が書く。手では書かない |
| `stamps` | 提案中の計画に `plan:revise` が書く。手では書かない（[画面先行](#画面先行)を参照） |

どのセクションも省略できます。省略したセクションと空のセクションは、同じ計画として扱われます。

## id と change

要素はすべて `id` と `change` を持ちます。id の名前空間は計画全体で 1 つです。先頭は英字にし、あとには英数字と `_`、`.`、`:`、`-` を使えます。慣例では、セクション名と名前をつなげて書きます (`model.comment`、`route.comments.store`)。要素どうしはこの id で互いを参照し、あとで改訂するときも要素は id だけで指すので、一度決めた id は変えないでください。

| `change.kind` | 意味 |
|---|---|
| `existing` | 参照するだけで変えない |
| `add` | 新しく足す |
| `alter` | その場で変える |
| `rename` | 名前を変える。`from` は旧名 (モデルならクラス名、カラムならプロパティ名、ルートならルート名) |
| `drop` | 取り除く。`reason` に理由を書く |

既存のテーブルやカラムに `alter`、`rename`、`drop` を使う場合は、既存の行をどう扱うかを `dataMigration` に書きます。書けるのは `{ "kind": "none", "reason": "…" }` か、`description` を付けた `backfill` または `manual` です。これを書いていない計画は承認されません。

```text
  column.post.summary: Column "summary" of "Post" is a "rename" on an existing table and states no dataMigration.
```

モデルに並べるのは、計画で変えるカラムと参照するカラムだけです。次の例は、例の計画で新しく足す `Comment` モデルを、5 つのカラムのうち 2 つに絞って示したものです。

```json
{
  "id": "model.comment",
  "change": { "kind": "add" },
  "name": "Comment",
  "table": "comments",
  "columns": [
    {
      "id": "column.comment.body",
      "name": "body",
      "change": { "kind": "add" },
      "type": "text",
      "nullable": false,
      "unique": false,
      "index": false
    },
    {
      "id": "column.comment.postId",
      "name": "postId",
      "columnName": "post_id",
      "change": { "kind": "add" },
      "type": "integer",
      "nullable": false,
      "unique": false,
      "index": true,
      "references": { "model": "model.post", "column": "id", "onDelete": "cascade" }
    }
  ],
  "relationships": [
    { "name": "post", "type": "belongsTo", "target": "model.post" },
    { "name": "author", "type": "belongsTo", "target": "model.user" }
  ],
  "fillable": ["body"]
}
```

カラム型は、Drizzle のビルダー名ではなく抽象的な型名で書きます。使えるのは `string`、`text`、`integer`、`number`、`decimal`、`boolean`、`date`、`datetime`、`json`、`uuid` の 10 種類です。`datetime` には `withTimezone` を、`decimal` には `precision` と `scale` を指定できます。

ほかのセクションも同じような形です。コントローラーにはアクションを並べ、各アクションに `body`、`params`、`query` で使う validator、`authorization` (ミドルウェアと Policy の ability)、`response` (Inertia のビュー、リダイレクト、Resource)、業務ルールを文章で書いた `rules` を書きます。リダイレクトの `to` には、着地する経路（`/posts`）、絶対 URL、または計画のあとも残る `GET` のルートの名前（`posts.index`）を書きます。どちらでもない値はチェックで失敗します。現在時刻を既定値にする日付・日時の列は `"default": "now()"` と書きます。scaffold は既定値をそのまま SQL としてスキーマに書くので、`now` だけだと列の名前として読まれます。ルートにはメソッド、パス、ルート名、アクションの id、ミドルウェア、`bind` を書きます。ビューにはページ id と props を書きます。フォームのフィールドにはルールを書き直さず、validator のフィールドを指定します。フォームのフィールドとアクションのラベルはページに表示される文字列なので、計画のほかの部分を別の言語で書く場合でも、アプリケーションの既定のロケールで書きます。ブラウザテストは、既定のロケールで表示したページでこのラベルを探します。アプリケーションモジュールに属する要素には `module` を付けます。

アクションには、必要のないものをチェックに求められないための宣言を 2 つ書けます。`POST`、`PUT`、`PATCH` のルートでリクエストのボディを読まないアクションは、`body` の validator の代わりに `"noBody": true` を書きます。こう書くと、チェックはボディの validator を求めなくなります（`plan:route-body`）。`body` の validator と一緒に書くと失敗します。サインインしていれば誰でも実行できるアクションは、`authorization` に `"anyUser": true` を書きます。こう書くと、サインインが必要でデータを変更するルートにも Policy を求めず（`plan:route-authorization`）、`forbidden` の振る舞いも求めません。モデルに Policy があるなら ability は残しておきます。そうすればアクションは Policy に問い合わせ続け、そのモデルに書き込むアクションで `guren audit` が探す呼び出しも残ります。サインインを求めないルートに `anyUser` を書くと警告になります（`plan:any-user`）。どちらも `planVersion` は `8` が必要で、`plan:revise` でどちらかを足すと計画は `8` に上がります。

`guren change:lane` は、ルートの `alter` と `drop` を両側のセキュリティ記録と照らし合わせて読みます。変更で消えたルートが `low` になるのは、1 つの開いた計画がそのルートを名前・メソッド・パスで `drop` していて、消えたルートのリクエストを受けうる同じメソッドか `ALL` のルートが無いときです。base でそのルートより後に登録されたルートも、head にあってそれまでそのリクエストを受けていなかったルートも数えます。変更したルートが `low` になるのは、次がそろうときです。名前、モジュール、アクションが両側で同じで、そのアクションが要素のアクションであること。変わったのがメソッド、パス、middleware、bindings、`.agent()` だけで、どれも要素の記述どおりであること（middleware は名前で比べ、`auth` はユーザーを必須にしていること。binding はルートのモデルに向いていて、`key` がセキュリティ記録の検索列と一致すること）。パスを移したルートには、元のパスと新しいパスの両方で重なりの検査を当てます。同じ名前かアクションの base のルートがほかにもあって同じ head のルートと組になるときは、宣言しません。アクションの検証や認可の変更は `medium` のままで、変更で外したガードは別に `authorization-removed`（`high`）になります。

## 受け入れ振る舞い

タスクの意図には、対象のエンティティ、そのタスクが受け持つ要素、動作を確かめる振る舞いを書きます。

```json
{
  "id": "AC-comments-4",
  "description": "A user cannot delete someone else's comment.",
  "kind": "forbidden",
  "actor": "user",
  "route": "route.comments.destroy",
  "given": ["a comment written by another user exists"],
  "expect": { "status": 403 }
}
```

`kind` には `success`、`validation`、`unauthenticated`、`forbidden`、`not-found`、`state` のどれかを書きます。検査は、計画が追加または変更するルートについて、この種類ごとに振る舞いを数えます。validator があるのに `validation` の振る舞いがないルートや、認証が必要なのに `unauthenticated` の振る舞いがないルートを報告します。

`expect` には `status`、`redirect`、`inertia`、`errors`、`database`、`sideEffects`（[副作用とそのきっかけ](#副作用とそのきっかけ)）、`exitCode`、`order`（[コンソールコマンドと並び順](#コンソールコマンドと並び順)）、`rows`（[一覧が持つ行](#一覧が持つ行)）を書けます。リクエストの `input` とデータベースの値は、`{ "name": "body", "json": "\"Nice post\"" }` のように値を JSON テキストとして書きます。`database` に、後のタスクで追加・変更するモデルの表を書くと、`plan:expected-model-unwaited` が警告します。その作業が済むまで振る舞いのステップは検証を通らないので、振る舞いは後のタスクに書いてください。

振る舞いは 1 つずつテストになり、テスト名には角括弧で囲んだ id を入れます。受け入れ振る舞いの id は `AC-` で始めてください。計画にない `AC-` の id が角括弧で書かれていると `plan:verify` が報告するので、打ち間違いに気づけます。

```ts
test("[AC-comments-4] a user cannot delete someone else's comment", async () => {
  const comment = await Comment.forceCreate({ body: 'Mine', postId: post.id, userId: author.id })
  await http.actingAs(reader).delete(`/comments/${comment!.id}`).assertStatus(403)
})
```

Guren は、GET 以外のリクエストに対するリダイレクトを 303 で返します。フォーム送信後にリダイレクトすることを期待する振る舞いには、`"status": 303` と書いてください。

計画の作業より前から成り立っている振る舞いには、`"alreadyHolds": true` を付けます。よくあるのは、計画が変更するルートのうち、いまの時点で認証が必要なものに対する `unauthenticated` の振る舞いです。ゲストはすでにサインインへ送られていて、計画はそれを変えずに保ちます。

```json
{
  "id": "AC-comments-6",
  "description": "A guest is sent to sign in before editing a post.",
  "kind": "unauthenticated",
  "actor": "guest",
  "route": "route.posts.edit",
  "given": [],
  "alreadyHolds": true,
  "expect": { "redirect": "/login" }
}
```

`tests` ステップは、実装ができる前にどの振る舞いのテストも失敗することを求めます。すでに成り立っていることのテストは、この時点で失敗できません。印を付けた振る舞いについてはテストがあることだけを確かめ、テストを実行するステップでは引き続き通ることを求めます。認証を計画そのものが追加する場合は印を付けないでください。そのテストは作業が終わるまで失敗するからです。`existing` のルートには、`unauthenticated` の振る舞いはそもそも要りません。

`plan:render` は、実装ができる前にテストが通ってしまうかもしれない振る舞いを、ページ上で警告します。Dev Center のレビューにも同じ警告が出ます。準備するものがなく、ルートがすでにあるか、前のタスクがマウントするものです。ルートがすでにあるなら、すでに成り立っていることを守る振る舞いには印を付け、そうでなければ計画した作業でしか満たせない前提や期待を書いてください。前のタスクが追加するルートなら、その振る舞いをそのタスクへ移します。そのタスクの tests ステップで失敗を確かめられるからです。まだ成り立ちようのない振る舞いに印が付いている場合も警告します。ルートがまだ応答しない場合、前のタスクがルートを追加する場合、計画がルートに認証を付けるのに、アプリケーションのいまのルートには認証がない場合です。

## 副作用とそのきっかけ

副作用は、ジョブ、イベント、リスナー、メール、通知のことです。散文の `trigger` に加えて、何がそれを起こすかを `triggeredBy` に id で書けます。

```json
{
  "id": "event.commentPosted",
  "change": { "kind": "add" },
  "kind": "event",
  "name": "CommentPosted",
  "trigger": "A comment is stored, not when a draft is saved.",
  "triggeredBy": ["action.comments.store"],
  "description": "Announces the new comment."
}
```

| 種類 | `triggeredBy` に書くもの |
|---|---|
| `event` | それを発行するアクション、ジョブ、リスナー |
| `listener` | 処理するイベントちょうど 1 つ |
| `job`、`mail`、`notification` | それを積む、または送るアクション、ジョブ、リスナー |

id では書けない条件があるので、`trigger` は引き続き必須です。計画の中に副作用を起こすものがなければ `triggeredBy` は省きます。空の一覧は受け付けません。チェック（`plan:trigger-kind`）は、どの id もこの表に合っているかを確かめます。

振る舞いの `expect.sideEffects` には、起きるはずの副作用を id で書けます。`{ "element": "event.commentPosted" }` は 1 回以上起きることを表し、`"times"` を付けると回数を指定できます。`0` は起きてはいけないことを表すので、断られたリクエストが積んではいけないジョブなどに使います。イベント、ジョブ、通知を書けます。テストでイベントを偽物にするとリスナーは動かないので、リスナーは書けません。メールの偽物はメッセージを記録しますが、組み立てたクラスは残らないため、メールも書けません。`tests` ステップは、リクエストの前に確かめる偽物を用意し、リクエストのあとにアサーションを書きます。そのアサーションがないテストは `plan:verify` で失敗します（[`plan:verify` によるテストのリクエストの読み取り](./implementation-plan-verification.md#planverify-によるテストのリクエストの読み取り)）。振る舞いは、起きると書いた副作用にだけ届きます。`"times": 0` で期待した副作用は、まだ存在しなくてもテストが通るので、どの振る舞いも期待していない副作用と同じく承認で受け入れられます。イベントやジョブと、イベントやジョブの先で送られるもの（イベントのリスナーやジョブが送るもの）を同じ振る舞いで期待すると、イベントやキューを偽物にしたテストでは、どのイベントやジョブのために用意した偽物でも、後者を送る処理が動きません。この場合は、振る舞いの id を持つテストを 2 つに分けます。チェックはこれを警告し、`tests` ステップは後者を `unwritten()` の呼び出しとして残します。

フローでは、イベントを `event` ノードとして描けます。ノードが指す副作用はイベントでなければなりません。

この 3 つを使う計画は `planVersion` を `3` にします。version 1 と 2 しか読めないリリースは、その計画を受け付けません。`plan:revise` でどれかを足すと、計画は `3` に上がります。`plan:status` は、きっかけを 1 つずつコードと照らし合わせます。指定したアクションそのもの、または指定したクラスが、その副作用を発行する、積む、または送る箇所があれば一致です。ヘルパーメソッドやサービスからの呼び出しは、アクションの呼び出しとしては数えません。リスナーなら、そのイベントを処理していれば（`static event` か `on()` のハンドラー）一致です。`triggeredBy` を持つ副作用は、すべてのきっかけが一致すると `wired`（配線済み）になります。リスナーはさらに、そのイベントに対して登録されていることも必要です。`events.listen()` で登録するか、そのイベントの `on()` ハンドラーの中で動かしていれば登録とみなします。別のイベントの `on()` ハンドラーは数えません。呼び出しのないきっかけが残っている間は `present` のままで、どのきっかけかを注記します（`alter` で、どのきっかけにも呼び出しがなければ `planned` です）。`triggeredBy` のない副作用は、クラスがどこかで使われていれば `wired` です。ソースに呼び出しが見つかっても、配線されていることがわかるだけで、実際に動くことの証明にはなりません。そのため、一致しただけでは `verified` にはなりません。

## コンソールコマンドと並び順

振る舞いが実行する対象は 1 つです。`route` の代わりに `command` を書くと、`commands` のエントリーを指定できます。そのエントリーの `make:command` が生成するコンソールコマンドを、テストで実行します。

```json
{ "id": "command.postsScheduled", "command": "guren make:command PostsScheduled --command posts:scheduled", "reason": "Ops list what is about to publish." }
```

```json
{
  "id": "AC-scheduled-publish-14",
  "description": "posts:scheduled prints the scheduled posts soonest first, ties by id.",
  "kind": "success",
  "actor": "ops",
  "command": "command.postsScheduled",
  "given": ["a post scheduled for Friday, then two scheduled for the same time on Thursday, inserted in that order"],
  "expect": {
    "exitCode": 0,
    "order": {
      "rows": { "lines": { "separator": "tab", "fields": ["id", "title", "publishedAt"] } },
      "by": [{ "key": "publishedAt", "direction": "asc" }, { "key": "id", "direction": "asc", "as": "number" }]
    }
  }
}
```

コンソールコマンドの名前は、この呼び出しから決まります。`--command` があればその名前、なければクラス名から `Command` を除いてケバブケースにしたものです。テストでは `TestApp.console()` でコマンドを実行します（[コンソールコマンド](./testing.md#コンソールコマンド)）。次のような `command` を指す振る舞いは、検査で失敗します。

- `make:command` の呼び出しではないもの、モジュールに生成するもの（`--module`）
- 上の例のように名前を先に書き、続けてフラグを書く形になっていないもの（`--command` の代わりの `-c` と、`--force` は読み取れます）
- カーネル自身が応答する名前（`help`、`list`、`--help`、`-h`）で登録されるもの、計画のほかのコマンドと同じ名前になるもの
- 計画のほかの `make:command` の呼び出しと同じクラスを生成するもの、名前を読み取れない `make:command` の呼び出しが計画にほかにあるもの

アプリケーションを読んで判定する検査も 2 つあります。1 つは、アプリケーションのコマンドクラスがすでに登録している名前です。プロジェクトルートと各モジュールの `app/Console/Commands` にあるクラスを、ソースの `static signature` から読み取るので、パッケージが登録するコマンドは対象になりません。もう 1 つは `src/console.ts` がないアプリケーションで、生成したコマンドを登録するファイルがないため失敗します。計画の `make:command` を実行したあとで計画を承認し直すと、その名前は計画が作ったものとして扱われます。ただし、その名前を宣言しているのが、この呼び出しで生成されるファイルだけの場合に限ります。

コマンドの振る舞いの `kind` は `success` か `state` です。実行するコマンドは計画が生成するので、`alreadyHolds` は付けられません。`input` は書けず、`expect` には `exitCode`、`order`、`rows`、`database`、`sideEffects` を書きます。`status`、`redirect`、`inertia`、`errors` はリクエストの振る舞いにだけ、`exitCode` はコマンドの振る舞いにだけ書けます。

`expect.order` には一覧の並び順を書きます。コマンドの振る舞いにも、ルートの振る舞いにも書けます。内容は `assertOrdered()` に渡すオブジェクトと同じです（[並び順のアサーション](./testing.md#並び順のアサーション)）。

| `rows` | 行の読み取り元 | 書ける振る舞い |
| --- | --- | --- |
| `{ "lines": { "separator": "tab", "fields": [...] } }` | コマンドが出力した行。`tab`、`comma`、`space` のどれかで区切り、名前を付けたフィールドに分けます | コマンド |
| `{ "prop": "comments" }` | `expect.inertia` のページの props へのドット区切りのパス。先頭はビューが宣言する prop です | ページを描画するルート |
| `{ "json": "data" }` | JSON ボディへのドット区切りのパス。`""` はボディそのものです | ページを描画しないルート |

`by` にはキーを順に並べ、それぞれに `direction`（`asc` か `desc`）を付けます。後ろのキーは、前のキーが同じ値の行の順序を決めます。出力された数字を数値として比べるキーには `"as": "number"` を付けます。`by` のキーは `fields` のどれかでなければならず、同じキーやフィールドを二度書くことはできません。ルートの振る舞いでは、ボディを持たないステータス（204、205、304）と並べた並び順はチェックで拒否されます。`expect.redirect`、それ以外の 3xx のステータス、`expect.errors` と並べた場合は警告になります。このようなレスポンスが行を持つことはまれですが、JSON を返す転送や、検証エラーの描画を差し替えたアプリでは行を返せるためです。

このアサーションは、順序の誤りを示しようのない行でも失敗します。そのため、テストが通るかどうかは `given` で決まります。期待する順とは別の順で行を挿入し、2 つ目以降の各キーについて、それより前のキーがすべて同じ値の行を 2 つ入れてください。`given` が空の並び順と、この条件を満たさない `seed` には、検査が警告を出します（[振る舞いが準備する行](#振る舞いが準備する行)）。

振る舞いが実行するコマンドは、その振る舞いのタスクの中で、`tests` ステップのあとの `commands` ステップで生成されます。ジェネレーターを実行する前はテストが失敗し、タスクの振る舞いを確かめるステップ（最後の `http` ステップ、なければ最後のステップ）で `handle()` を書くと通ります。そのため、1 つのコマンドの振る舞いは 1 つのタスクにまとめます。2 つのタスクの振る舞いが同じコマンドを実行する計画は、検査で失敗します。`entity` に同じモデルを書いたタスクは 1 つのタスクとして扱われます。どの振る舞いも実行しないコマンドは、これまでどおり `task/foundation` に入ります。

コマンドが読むものは、計画では 2 通りの方法で書けます。行を準備するコマンドの振る舞い（[振る舞いが準備する行](#振る舞いが準備する行)）があると、そのタスクは準備するモデルを追加・変更するタスクを待ちます。コマンドが読むモデルを `entity` に書いたタスクも、そのモデルの変更を待ちます。`entity` が計画のモデルでないタスクは、ほかの振る舞いがリクエストするルートのタスクと、コマンドの振る舞いが準備するモデルのタスクしか待ちません。そのため、待たないタスクに作業がある場合は `plan:render` が警告を出します。ただし、コマンドを実行する振る舞いがどれも行を準備していれば、この警告は出ません。モデルを `entity` に書いたタスクと、そのモデルを変更するタスクが互いに依存していて、コマンドのタスクが計画の中で先にある場合も、モデルの変更を待てないので警告になります。

振る舞いが実行するコマンドは、`plan:status` がコードと照らし合わせます。`app/Console/Commands/<Class>.ts` にクラスができるまでは `planned`（未着手）で、クラスの `static signature` が計画した名前を登録していれば `present`（存在する）になります。さらに `src/console.ts` がそのファイルからクラスを import して、`kernel.registerMany([PostsScheduledCommand])` のように使っていれば `wired`（配線済み）です。`static signature` が別の名前を登録していると `drifted`（計画と食い違う）、文字列リテラルでなければ `blocked`（読み取れない）になります。すでに生成したコマンドを実行する振る舞いを、あとから計画の改訂で足した場合は、失敗ではなく警告になります。計画を承認した時点ではその名前を記録していないためです。検証の記録は 2 つのファイルの内容に結び付くので、どちらかを編集すると、コマンドを検証済みにした記録は無効になります。どの振る舞いも実行しないコマンドは、実行されたかどうかを読み取る手段がないので、これまでどおり `unjudged`（判定しない）です。

`command`、`expect.exitCode`、`expect.order` のどれかを使う計画は `planVersion` を `4` にします。version 1 から 3 しか読めないリリースは、その計画を受け付けません。`plan:revise` でどれかを足すと、計画は `4` に上がります。`plan:scaffold` は、コマンドの振る舞いのテストに、コマンド名を渡す `TestApp` の `console()` 呼び出しを書きます。カーネルは、アプリケーションの起動後に `src/console.ts` から読み込みます。`exitCode` と `order` は、その結果に対するアサーションとして書きます。ルートの並び順は、計画のリクエストにつなげて書きます。`plan:verify` は、テストを実行する前にその中身を読みます。コマンドを指す振る舞いでは、id を持つテストが `TestApp` の `console()` を呼び、コマンド名を文字列リテラルで渡している必要があります。並び順を期待する振る舞いでは、そのリクエストまたはコマンドの結果に対して `assertOrdered()` を呼び、計画と同じ並び順をリテラルで渡します。呼び出しにそのままつなげるか、結果を受けた `const` に対して呼んでください。どちらかが欠けていると、テストを 1 件も実行しないままステップが失敗します。

## 一覧が持つ行

`expect.rows` には、ページ、JSON のボディ、コマンドの出力が一覧に含める行と、除く行を書きます。テストではこれを `assertRows()` で確かめます（[行のアサーション](./testing.md#行のアサーション)）。上の表の `rows` で取り出し元を決め、一覧が含む行を `has` に、除く行を `missing` に書きます。両方を書いてもかまいません。行は `expect.database` と同じく名前と JSON の値の組で書き、テストでは同じ名前と値のオブジェクトを `assertRows()` に渡します。

```json
{
  "id": "AC-comments-12",
  "description": "A hidden comment is left out of the post page.",
  "kind": "success",
  "actor": "guest",
  "route": "route.posts.show",
  "given": ["a post with the comment \"Still here\" and the hidden comment \"Spam\""],
  "expect": {
    "status": 200,
    "inertia": "view.posts.show",
    "rows": [
      { "rows": { "prop": "comments" }, "has": [{ "name": "body", "json": "\"Still here\"" }] },
      { "rows": { "prop": "comments" }, "missing": [{ "name": "body", "json": "\"Spam\"" }] }
    ],
    "database": [{ "table": "comments", "has": [{ "name": "body", "json": "\"Spam\"" }] }]
  }
}
```

`expect.database` と同じく 1 つのエントリーには 1 行を書くので、2 行が一覧にあることを期待するならエントリーを 2 つ書きます。行は、各 `name` の値が `json` の値と JSON として等しいときに一致します。prop と JSON のボディでは、ドットを含む名前は行の中をたどります。出力の行では、名前は `fields` のどれかをそのまま指し、値は文字列です。次のものはチェックで拒否されます。

- 振る舞いの対象が返さない取り出し元（判定は `expect.order` と同じ規則）と、ボディを持たないステータス（204、205、304）と並べた行
- `has` も `missing` もないエントリー、1 行の中で二度書いた名前、空の部分や `__proto__` を含む名前、数として読めないほど大きい数
- 出力の行で、`fields` にない名前、文字列でない値、行の区切り文字を含む値
- 同じ取り出し元の `has` と一致する `missing` の行（どのレスポンスも満たせません）
- ビューがリソースで型付けした prop をそのまま指す取り出し元（`"comments"` のとき。`"comments.data"` は対象外）で、先頭の部分がそのリソースのフィールドにない名前
- 準備した行のどれとも一致せず、`has` を持つ `expect.database` もない `missing`（行がそもそも作られなくてもテストが通ってしまうため）

行が除かれたことは、テストがその行を作ったときにしか確かめられません。そのため、`given` が空で `seed` もないまま `expect.rows` を書くと、チェックが警告を出します。`expect.redirect`、それ以外の 3xx のステータス、`expect.errors` と並べた行も、並び順と同じく警告になります。

`expect.rows` を使う計画は `planVersion` を `6` にします。version 1 から 5 しか読めないリリースは、その計画を受け付けません。`plan:revise` で足すと、計画は `6` に上がります。`plan:scaffold` は、エントリーごとに `assertRows()` を 1 つ、計画のリクエストまたは `console()` の結果に対して書きます。位置は `assertInertia()` か `assertExitCode()` の後、`assertOrdered()` の前で、`has` と `missing` は名前と値のオブジェクトとして書きます。`plan:verify` は、テストを実行する前にその中身を読みます。各エントリーには、そのリクエストまたはコマンドの結果に対して、リテラルが一致する `assertRows()` が必要です。呼び出しにそのままつなげるか、結果を受けた `const` に対して呼んでください。欠けていると、テストを 1 件も実行しないままステップが失敗します。`assertRows()` が失敗すると、結果（`violated`、`unexercised`、`unreadable` のどれか）、渡された行、読んだ行が報告され、ステップの記録にも残ります。

## 振る舞いが準備する行

`seed` には、振る舞いのテストがリクエストの前に入れる行を、入れる順に書きます。各行は計画のモデルを指し、属性を計画のモデルの列名で設定します。それより前に準備した行の列を、属性の値にすることもできます。行で書けないことは、これまでどおり `given` に書きます。

```json
"seed": [
  { "as": "writer", "model": "model.user", "values": [{ "name": "name", "json": "\"Writer\"" }] },
  {
    "as": "later",
    "model": "model.post",
    "values": [{ "name": "title", "json": "\"Later\"" }, { "name": "publishedAt", "json": "\"2099-03-02T09:00:00.000Z\"" }],
    "refs": [{ "name": "userId", "row": "writer" }]
  }
]
```

`as` は振る舞いの中での行の名前です。`values` の書き方は `expect.database` の行と同じですが、`expect.database` が SQL の列名（`published_at`）で書くのに対して、こちらは属性名（`publishedAt`）で書きます。`refs` は、`row` で名指しした前の行の `column` を読みます。`column` を省くと `id` です。計画がほかに変えないモデルは、`"change": { "kind": "existing" }` で計画に載せます。時刻は固定の値で書きます。今と比べるだけの規則なら、遠い未来か遠い過去の時刻にすると、毎回同じ行になります。

同じ名前の行が 2 つあるもの、後に準備する行や存在しない行を参照するもの、1 行で同じ属性を二度設定するもの、モジュールのモデルの行、計画のモデルにもアプリの表にもない属性は、チェックで拒否されます。名前が列の SQL 名だった場合は、属性名を提案します。スキーマの読み取りで見えない列があるとき（スプレッドした列など）と、表を読めないときは警告にとどめます。`plan:seed-required` は、表が `NOT NULL` で既定値なしと宣言している列を行が設定していないときに警告します。自動で採番される整数のキーは対象外です。計画が追加するモデルでは、計画の列で判定します。モデルの基底クラスが作成時に受け取るフィールドも属性として扱います。`AuthenticatableModel` では、ハッシュにして保存する `password` がそれにあたり、`tests` ステップは文字列として書きます。

ほかに 2 つのチェックが警告を出します。`plan:seed-actor` は、アクターが指す行のモデルでアプリがサインインしないときに警告します。このとき `plan:render` はアプリを introspect して、ユーザーのプロバイダを読みます。プロバイダが custom のとき、登録されたプロバイダがないとき、アプリを読めなかったときは何も言いません。コマンドのテストは誰としてもサインインしないので、コマンドの振る舞いは対象外です。`plan:seed-model-unwaited` は、振る舞いのテストを実行するタスクが、準備するモデルを追加・変更するタスクを待たないときに警告します。表に列ができる前にテストが走ることがあるためです。待ちを足すのはコマンドの振る舞いの準備だけで、その待ちも依存の循環で外れることがあります。ルートの振る舞いと、待ちが外れたコマンドの振る舞いは、変更より後のタスクに書いてください。`screens: 'first'` の計画では、画面のタスクが受け持つ振る舞いはそのタスクで実行され、どのスライスよりも先に走ります。

`seed` があると、ほかに 3 つのチェックが変わります。どれも一覧に並ぶモデルの行を読みます。一覧に並ぶモデルは、prop ではその型に使ったリソースのモデルです（リソースのない prop ではモデルを決めません）。出力の行と JSON のボディでは、タスクが `entity` に書いたモデルです。タスクがモデルを指さないとき（コマンドのストーリーのタスク）は、`id` 以外の並べるキーをすべての行に書いた、準備したモデルがちょうど 1 つあれば、それを使います。`plan:order-given` は、それらの行が期待する順のまま準備されているとき、書いた id の順に並べると期待する順になるとき（SQLite は表を id の順で返します）、2 行未満のとき、あるキーについて、それより前のキーがすべて同じでそのキーだけが異なる 2 行がないときに警告します。どの行も `id` を書いていなければ、挿入した順を `id` の順とみなします。そのモデルの準備した行と一致する `expect.rows` の `missing` には、`expect.database` の行が要りません。参照 (ref) は参照先の行が書いた値として、出力の行のフィールドは値を文字列にしたものとして比べます。そのモデルの行を準備した振る舞いには、`given` が空のときの警告は出ません。リソースのない prop の行の期待では、行を 1 つでも準備していれば、この警告は出ません。出力の行や JSON のボディで、並べるモデルを準備した行から 1 つに決められないときも、並び順の警告は出ません。また、準備の書き方にかかわらず、最初のキーが `id` の昇順の並び順には `plan:order-storage` が警告を出します。SQLite はそのような表を id の順で返すので、並べ替えを消してもテストが通るためです。

`seed` を使う計画は `planVersion` を `7` にします。version 1 から 6 しか読めないリリースは、その計画を受け付けません。`plan:revise` で足すと、計画は `7` に上がります。準備した行のモデルに振る舞いが届いたとはみなさないので、行を準備してもモデルの検証にはなりません。テストの雛形は、準備する行をモデルで挿入し、アクターが指す行でサインインして、ルートが `bind` するモデルの行が 1 つだけならその行をリクエストします（[計画からコードとテストを生成する](./implementation-plan-scaffolding.md)）。準備を seed だけで書いた振る舞いのテストは、アクターが行か `guest` で、パスのパラメーターをルートの `bind` が覆っていれば、書かれたまま動きます。

## 質問

質問には、書き手が一人では決めきれなかった判断を書きます。選択肢、計画が仮に選んだもの、答えが変わったときに影響を受ける要素を並べます。

```json
{
  "id": "Q-delete",
  "question": "Does deleting a comment remove the row?",
  "options": [
    { "label": "hard delete", "consequence": "The row is removed; no deleted_at column." },
    { "label": "soft delete", "consequence": "A deleted_at column is added and lists filter on it." }
  ],
  "assumed": "hard delete",
  "affects": ["model.comment", "action.comments.destroy"]
}
```

質問が残っている計画は承認できません。答えが出たら計画を編集して反映します。答えに沿って要素を直し、質問を消して、決めたことを `assumptions` に残してください。承認前の計画は、`plan.json` を直接編集して変えるのが普通です。

## Provider と config

`providers` と `config` には、変更が `createApp()` の `providers` と `config` の配列に足すものを書きます。Provider は `app/Providers/<className>.ts` の default export、config の定義は `config/<name>.ts` の default export です。

```json
{
  "planVersion": 2,
  "providers": [{ "id": "provider.jobs", "change": { "kind": "add" }, "className": "JobsProvider", "purpose": "Registers the queue jobs" }],
  "config": [{ "id": "config.queue", "change": { "kind": "add" }, "name": "queue" }]
}
```

- `change.kind` は `add` か `existing` です。登録を変えたり外したりする判断はレビューする人に任せるので、ほかの種類はスキーマが受け付けません。
- どちらかのセクションを持つ計画は `planVersion` を `2` にします。version 1 しか読めないリリースは、その計画を受け付けません。`plan:revise` で項目を足すと、version 1 の計画は `2` に上がります。
- 追加する Policy が必要とする Provider は書きません。`plan:scaffold` が `<Policy>Provider` を Policy と一緒に書いて登録するので、同じ名前の `providers` の要素はチェックで失敗します。
- 名前はクラス名と同じように照合します。ファイルが既にある `add` と、ファイルが見つからない `existing` は失敗します。同じ名前の要素が 2 つある場合も失敗します。
- 追加する Provider を受け持つステップで `plan:scaffold --entries` を実行すると、空のクラスとして書かれ、登録されます。タスクのコマンドが先に書いていれば書きません。config の定義はインストールするコマンドが書き、scaffold は書きません ([Provider と環境変数](./implementation-plan-scaffolding.md#provider-と環境変数-planscaffold-entries))。
- `plan:status` は、ファイルがあれば `present`(存在する)、エントリの `createApp()` がそのファイルの default export を並べていれば `wired`(登録済み)と判定します。登録には振る舞いのリクエストが届かないので、`plan:approve` はコマンドと同じく、追加する項目をステップの検証が通った時点で完了として受け入れます。
- `guren change:lane` は、どちらかの配列に足した項目を `provider-added` か `config-added` として読みます。開いている計画のうち 1 つだけがその名前の要素を足していて、項目が決まった場所のファイルの default import なら、`low` に下げます。Provider や config のファイル自体は `medium` のままです。計画が決めるのはファイルの名前だけで、中身までは決めないからです。

## 環境変数

`env` には、変更が `config/env.ts` の `defineEnv({ … })` に足すキーを、プラグインのマニフェストと同じ書き方で並べます。

```json
{ "id": "env.queue", "change": { "kind": "add" }, "key": "QUEUE_CONNECTION", "type": "enum", "choices": ["sync", "redis"], "default": "sync", "description": "The queue driver." }
```

- `type` は `string`(省略時)、`url`、`number`、`port`、`boolean`、`choices` を伴う `enum` のどれかです。`default` を持つキーは未設定になりません。`default` も `required` も持たないキーは省略できるキーになります。`secret` を付けると値を表示しません。`description` は `.describe()` の文言です。
- キーの宣言は、`guren plugin` がそのキーについて書く宣言と同じ意味で読みます。文字列の `default` を持つ `port` のように、このコマンドが受け付けないキーはチェックで失敗します。改行を含む `description` も同じです。計画はコミットされてページにもなるので、`default` を持つ `secret` のキーも失敗します。同じキーの要素が 2 つある場合と、`config/env.ts` が既に宣言しているキーを `add` にした場合も失敗します。
- `plan:status` は `config/env.ts` をソースのまま読み、キーのビルダーの連なりを計画のものと比べます。`.describe()` は比べず、`.secret()` を呼ぶ連なりは表示しません。`Env` がフレームワークから import したものでなければ、連なりは比べません。`type` を書かず `"default": "sync"` とだけ書いたキーなら、`Env.string().default('sync')` は一致し、`Env.string()` は一致しません。追加するキーは、コマンドと同じく、ステップの検証が通った時点で承認時に受け入れます。
- `guren change:lane` は、`defineEnv()` に足したキーを `env-added` として読みます。開いている計画のうち 1 つだけがそのキーの要素を足していて、宣言が要素の書いたとおりなら `low` に下げます。キーを変えたり外したりした場合、ファイルは `source-edited` のままです。キーと一緒にコメントを足したり消したりした場合や、`// @ts-expect-error` のようなディレクティブを別のコードの上に動かした場合も同じです。
- 追加するキーを受け持つステップで `plan:scaffold --entries` を実行すると、キーが `config/env.ts` に宣言され、`.env.example` にも書かれます。タスクのコマンドが先に宣言していれば書きません。
- ほかの 2 つのセクションと同じく、`env` を持つ計画は `planVersion` を `2` にします。

## ナビゲーションのエントリー

`navigation` には、変更が `config/navigation.ts` に足す、変える、外すエントリーを、ルートごとに 1 つずつ並べます（[ナビゲーション](./navigation.md)）。

```json
{ "id": "nav.jobs", "change": { "kind": "add" }, "route": "route.jobs.index", "label": "Jobs", "auth": "required", "can": { "ability": "viewAny", "policy": "policy.job" } }
```

- `route` には、計画にあるルートの id か、アプリが登録しているルートの名前を書きます。計画のルートは、パラメーターの無い `GET` で、アクションがページを描画するものに限り、ルート、アクション、ページのどれも外すものであってはいけません。アプリのルートはメソッドとパスだけを確かめ、ページを描画するかどうかは `guren check` が判定します。計画が外す、名前を変える、または足すルートを名前で書くと失敗するので、名前を変えるルートや足すルートは id で書きます。id がアプリの別のルートの名前と同じ場合も失敗します。
- 足すエントリーには `label` を書き、計画のロケールの言葉にします。`auth` は `required`、`guest`、`any` のどれかで、`where` はユーザーが一致すべき `{ "field", "value" }` の組の並び（同じフィールドは 1 回だけ）、`can` は Policy の要素が持つ ability を指定します。エントリーはルートで見分けるので、`change.kind` は `add`、`existing`、`alter`、`drop` のどれかです。リンク先を別のルートに移すときは、外して足します。
- 検査では、同じルートの要素が 2 つあるとき、`config/navigation.ts` に既にあるルートを `add` するとき、無いルートを `alter` や `drop` するときに失敗します。
- `plan:status` は `config/navigation.ts` をソースのまま読みます。足すエントリーは、表示する相手の全体で比べます。対象はラベル、`auth`（省略すると `any`）、`where`、`can`（省略すると無し）です。変えるエントリーは、書いたフィールドだけを比べます。`can` は、そのモデルのファイルから import したクラスのときだけ一致とみなします。エントリーは `createApp()` が `config/navigation` を並べた時点で配線済みになり、外すエントリーは、そのルートのエントリーがファイルから消えた時点で完了です。エントリーは、コマンドと同じく、ステップの検証が通れば承認時の受け入れで完了になります。
- エントリーは、そのルートが描画するページのタスクの pages ステップに入ります。アプリのルートのエントリーは Foundation に入ります。scaffold はエントリーを書かず、`guren nav:add` と `nav:remove` が書きます。計画を承認すると、`plan:next` は、ステップが持つエントリーのうちファイルにまだ反映されていないものについて、ルートを名前で書いた実行用のコマンドを示します。コマンドで書けないもの（`alter`、`where`、モジュールのモデルへの `can`、既にあるが表示する内容が違うエントリー）は、手で書く内容を示します。免除したエントリーは示しません。`config/navigation.ts` が無いときや、書き手が読めないときは、コマンドを示さず理由を表示します。
- `guren change:lane` は、`config/navigation.ts` の編集がエントリーの追加、変更、削除と、`can` のモデルの import だけなら、ルートごとに `nav-added`、`nav-changed`、`nav-removed` として読みます。開いている計画のうち 1 つだけが、そのルートに同じ変更の要素を持っていれば、それぞれ `low` になります。足したエントリーは要素の書いたとおりで余分なものが無いこと、変えたエントリーは書いたフィールドが要素のとおりで残りが元のままであること、外したエントリーはルートが一致することが条件です。`can` のモデルは、`app/Models/<Name>`（モジュールのモデルなら `modules/<module>/app/Models/<Name>`）からクラスを名前で import していて、head のそのファイルがクラスを export しているときだけ宣言どおりとみなします。次の場合、ファイルは `source-edited` のままです。残したエントリーの順番を変えたり、別のコードに書き換えたりした場合、読み手が読まないキーや同じキーを 2 回書いた場合、ほかの import や文を変えた場合、コメントを変えた場合です。
- `navigation` を持つ計画も `planVersion` を `2` にします。

## 画面先行

`"screens": "first"` にすると、計画が足す画面をバックエンドより先に作ります。アクションがまだ無いうちに、人がプロトタイプのフィクスチャ（[プロトタイプファースト](./prototype-first.md)）で画面を確かめられます。対象は計画が足すものだけです。動いているルートをフィクスチャに載せると本番から外れてしまうので、変えるページ、ルート、バリデーターは今までどおり各タスクに残ります。

このときタスクの組み立てでは、Foundation の後、ほかのどのタスクよりも前に `task/screens` タスクを 1 つ置き、ほかのタスクはすべてこれを待ちます。

- `pages` ステップでは、足すページを書き、足すルートのうちアクションがページを描画するかリダイレクトするものを `prototype` ハンドラーで登録します。`bind` と `.agent()` は付けません。これらは `creates` に並び、存在すればこのステップでは済んだものとみなします。完了させるのは、それぞれのタスクの `http` ステップで、`wired` になった時点です。JSON を返すルートはここでは作りません。
- 同じステップで、作ったルートのアクションが指す足すバリデーター（作ったページのフォームが作ったルートへ送るなら、そのフォームのものも）と、`can` の無い足すナビゲーションのエントリーも完了させます。`can` のあるエントリーは、Policy を足すタスクの `http` ステップに入ります。画面を作る時点では、Policy がまだ無いからです。
- 作ったルートの振る舞いのうち、アクションが無くてもミドルウェアか契約で答えが決まるものは、screens タスクの `tests` ステップに移ります。`auth` ミドルウェアのあるルートの `unauthenticated` と、リクエストのスキーマ（本文を送るメソッドなら `body`、それ以外は `query`）で `errors` を返す `validation` がこれに当たります。`validation` でも、`expect.database` か `expect.sideEffects` を持つものは各タスクに残ります。ほかの振る舞いは各タスクに残ります。
- ほかのタスクでは、足すページを、それを描画するアクションのタスクの `http` ステップで完了させます。そのための `pages` ステップは作りません。
- Foundation は screens タスクより前に来るので、Foundation が完了させるルートやページは、バリデーターと振る舞いも含めて、画面先行でないときと同じく Foundation で作ります。

`plan:status` は、`prototype` ハンドラーに載っている足すルートを `drifted` とは読まず、計画のアクションへの昇格を待つ `present` と読みます。昇格で付く bind とエージェントツールの差も同じ扱いです。

screens タスクの `pages` ステップでは、`guren check` の後に `build:prototype` も実行します。このスクリプトは、人が確かめる静的なビルドを作るもので、`guren add prototype` が `package.json` に書きます。スクリプトが無いアプリでは `blocked` になります。このステップの記録にはフィクスチャ（`resources/js/prototype/index.ts`）の指紋も入るので、フィクスチャを編集すると記録が失効します。こうした計画のために `plan:scaffold` が書くテストの雛形は、`TestApp.fromApp(app, { prototypeFixtures: false })` で `TestApp` を作ります。フィクスチャに載ったままのルートは、ミドルウェアと契約を通った後で 501 を返すので、アクションが要る振る舞いにフィクスチャが答えることはありません。

screens タスクの `pages` ステップは `plan:scaffold` で書けます。作るルートのうち、アクションを entity のタスクが完了させるものは、その entity の routes ファイル（`routes/<collection>.ts`）に `prototype` ハンドラーで書かれます。名前、メソッド、パス、`auth` ミドルウェア、契約のスキーマは付きますが、`bind` とエージェントのツールは付きません。書いたファイルは、エントリの registrar の先頭から呼ばれるようになります。このステップが完了させるバリデーターは、その entity のバリデーターファイルに書かれます。`guren add prototype` が書くフィクスチャのモジュールと `createApp({ prototype })` のローダーが無いアプリでは、何も書かずに拒否します。ほかのタスク、モジュール、既存の entity のルートと、モジュールのバリデーターは書かずに一覧に出すので、このステップで手で書きます。entity 側の scaffold ステップはどちらのファイルも書かないので、その entity のほかのルートとバリデーターは `http` ステップで書きます。

同じ実行で、ページのデータ型とフィクスチャも書きます。作る view の props が名指しする追加 resource ごとに、計画の fields から `resources/js/types/<Model>.ts` の `<Model>Data` を書きます。`Data.<Name>` は resource ができるまで存在しないので、ページはその prop をこのデータ型で型付けします。フィクスチャには、データ型ごとに 3 行の seed と、登録したルートごとのエントリを書きます。ページを返すエントリは、resource の prop を seed から埋めます。配列なら一覧をそのまま渡し、単数ならルートの 1 つのパラメーターで 1 行を探します。redirect は、`to` と形の合う名前付きの `GET` ルートへ飛ばします。候補は、この実行で登録するルートと `.guren/routes.gen.ts` に載っているルートです。合うものが無いときと、`to` にクエリが付いているときは、パスで飛ばします。書けない値は `resources/js/prototype/unwritten.ts` の `unwritten()` を呼ぶ形にします。型チェックは通り、画面を開いたときに例外を投げます。データ型のファイルがすでにあって型を export していれば（`make:feature --prototype` が書いたものなど）、そのファイルは残し、宣言されていない項目だけを足します。`definePrototype()` に、オブジェクトを返す `state` と `routes` のオブジェクトが無いフィクスチャと、登録するルートのエントリをすでに持っているフィクスチャでは拒否します。あとで entity の scaffold ステップが resource を書くときは、このデータ型を payload の型引数にします。そのため `toArray()` が画面と合わなくなると、型チェックで落ちます。

前に書いた `pages` ステップに改訂で要素が増えたときは、`plan:scaffold` がステップのファイルに足りない分だけを書きます。増えた分を手で書かずに、画面を歩く作業を続けられます。routes ファイルに同じ名前のルートが登録されていなければ、そのルートを、計画でそのルートより後に並ぶ最初のルートの前に入れます。後に並ぶルートが無ければ末尾です。重なるルートより後に登録したルートは応答しないためです。必要な `auth` のエイリアスと import も足します。バリデーターファイルが export していないバリデーターは末尾に足し、データ型が宣言していない項目はデータ型に足します。フィクスチャには、増えたルートのエントリと、`state` に無いデータ型の seed を足します。すでにある seed の行と、エントリが足す行には、増えた項目の値を入れず、そのことをレポートに出します。値の無い行を足すエントリは型チェックで落ちますが、seed の行は `as` で型を付けているので落ちません。読めないファイルには何も書かず、書くはずだった内容を手で書くものとして一覧に出します。前の実行で書いた routes ファイルは、もう一度マウントしません。このようなステップでは `plan:next` がこの実行を示し、足りないものを一覧に出します。書くものが残っていなければ拒否します。

その `http` ステップで、各ルートを昇格させます。`prototype` の代わりにアクションを書き、計画にある `bind` と `agent` のオプションを足して、それらが指すものを import します。ファイルが screens タスクの書いたままなら、すべてのルートを昇格させた後の形を `plan:next` が表示します。変更レーンが昇格として読むのはこの編集だけなので、ファイルのほかの部分は変えないでください。

画面先行の計画は、提案（`plan:approve --propose`）した状態で進めます。人が承認の前に画面を確かめられるようにするためです。`plan:next`、`plan:scaffold`、`plan:verify` は、こうした計画が draft のうちは拒否します。提案中は screens タスクだけを扱います。`plan:next` は screens タスクのステップを返し、ほかのステップは承認待ちとして一覧に出します。計画全体の `plan:verify` も screens タスクだけを実行し、Stop hook は印の付いた screens のステップを検証します。ほかのタスクのステップを渡すと、名前を挙げて拒否します。Foundation に作業があるときは、screens タスクがそれを待ちます。Foundation の作業は本番で動くので承認を待ち、その計画の画面は承認の後に確かめることになります。ほかのタスクの足す要素がすでにある間と、作るルートが `prototype` ハンドラー以外で動いている間は、screens のステップは検証が通りません。記録には、それぞれが画面より先に作られたものとして並びます。`plan:waive`（`--remove` を除く）と `plan:close` は今までどおり提案中の計画を拒否し、`change:evidence` も提案中の計画のステップは実行しません。画面の検証が通ったら、Dev Center の歩きで画面をビルドし、開いているページの view にコメントを残せます。

`screens` を持つ計画は `planVersion` を `5` にします。`plan:revise` で `screens` を付けると、計画は `5` に上がります。`plan:scaffold` が screens タスクについて書くのは、`tests` ステップのテストの雛形と、`pages` ステップのページ以外のすべてです。`guren plan --print-prompt` は、計画がページを足し、アプリに prototype のフィクスチャのモジュールがあるとき、`"screens": "first"` を書くよう指示します。

画面を歩いて付けたコメントは、`plan:revise` で計画に反映します。`plan:revise` は提案中の計画も親として受け付けます。基準点は提案のときに刻んだものなので、改訂で足したり名前を変えたりした要素はその対象に入っていません。そこで改訂では、そうした要素ごとに刻印を基準点の隣の `stamps` に書きます。`stamps` の値は基準点の値より先に読まれるので、承認のときには、作った要素を衝突と区別できます。刻印する要素がすでに作られていたり、その名前を別のものが使っていたりするときは、何も書かずに拒否します。その状態で刻印すると、衝突が通ってしまうためです。そのため提案中は、先に改訂してから作ります。改訂の後は `plan:approve --propose` をもう一度実行してください。提案は親のハッシュを指しているので、そのハッシュで検証が通った screens のステップも検証し直しになります。提案し直す前にもう一度改訂した場合も、名前を変えた要素は最初の改訂と同じように刻印されます。アプリケーションは `plan:approve` と同じ場所から読みます。`--app` を渡せばそのディレクトリ、渡さなければ作業ディレクトリです。名前が変わらない要素の刻印は次の改訂にも引き継がれ、承認済みの計画を改訂しても刻印は書かれません。`stamps` を持つ計画は `planVersion` を `6` にします。

## コマンド

計画の `commands` は `plan:next` が実装エージェントに渡し、エージェントは書かれたとおりに実行します。そのため、書けるのは Guren のジェネレーターだけです。

```json
{ "id": "command.attachments", "command": "guren add attachments", "reason": "Comments take images." }
```

検査を通るのは、`guren <subcommand>` か `bunx guren <subcommand>` の形で、サブコマンドが `make:migration` 以外の `make:*`、`lang:publish`、`nav:add`、`nav:remove`、`add plugin` 以外の `add <blueprint>` のどれかであるコマンドです。引数に使えるのは文字、数字、`_-.,:/=@+%` で、空白を含む値は一重引用符か二重引用符で囲みます (`--fields "title:string,body:text?"`)。シェルの演算子、`$`、バックスラッシュ、閉じていない引用符があると検査は失敗します。絶対パスの引数や、`..` でアプリケーションの外に出る引数も失敗します (`--path /etc`、`--app=../other`)。

この検査で制限しているのはシェルの構文とジェネレーターの書き込み先で、`--force` などジェネレーターごとのその他のフラグは判断しません。ここに挙げた以外のコマンドも失敗します。`bun run db:migrate` は計画に書くものではなく、`data` ステップの検証コマンドとして実行されます。

この検査が失敗している間は `plan:approve` が承認を拒否し、こうしたコマンドを含む計画には、下書きでも承認済みでも `plan:next` がステップを渡しません。

コマンドは、計画に書いた要素をどのステップも作らないうちに、最初に実行されます。そのため `commands` には、計画に書いていないものだけを置きます。振る舞いが実行するコマンドだけは例外で、その振る舞いのタスクの中で生成されます（[コンソールコマンドと並び順](#コンソールコマンドと並び順)）。計画が追加する要素や名前を変える要素のジェネレーターは、先に実行すると後のステップが壊れる場合に、もうひとつの検査で失敗します。

- API 専用でないアプリでは、計画が追加するモデルを `plan:scaffold` がプロジェクトのルートに書き、そのテーブル、バリデーター、Resource、Policy、コントローラー、ルート、副作用も一緒に書きます。すでにある対象は書かずに拒否するので、追加する `Comment` モデルと並べた `guren make:model Comment` はここで拒否されます。
- 追加するモデルのテーブルを `db/schema.ts` に宣言するブループリントは、`data` ステップと同じテーブルを二重に宣言します。マイグレーションまで生成するものもあり、`sessions` テーブルのモデルを追加する計画に書いた `guren add session` はその両方を行います。
- まだどのステップも書いていないものを import する出力は、`commands` ステップの型チェックを失敗させます。`guren make:factory CommentFactory` は、計画が追加する `Comment` モデルを import します。

どの scaffold も書かず、何からも import されない雛形は通ります。追加するモデルのないタスクに計画が追加するジョブがその例で、雛形はそのステップで書き直します。指摘には要素とそれを書くステップが示され、この検査が失敗している間も `plan:approve` は承認を拒否します。

1 つのファイルだけを書くジェネレーターなら、`guren change:lane` はそのコマンドが書いたファイルを、コマンドが宣言したものとして読みます。対象は `make:model`、`make:controller`、`make:resource`、`make:validator`、`make:policy`、`make:provider`、`make:middleware`、`make:route`、`make:factory`、`make:channel` と、副作用の 5 つのジェネレーターです。追加したファイルは、コマンドの名前、フラグ、`--module` からジェネレーターが書く内容のままなら `low` になります。コメントも比べるので、`// @ts-nocheck` を足すと `medium` のままです。

そのモジュールで計画が追加する要素がファイルのクラスを受け持つときは、`plan:scaffold` が書くファイルと同じく、その要素の検査で判定します。モデル、Resource、バリデーター、副作用は名前を export していれば通り、Policy とコントローラーは計画した ability やアクションのほかに何も持たなければ通ります。Provider は起動時に実行され、ルートファイルはルートを登録するので、この 2 つはいつもジェネレーターが書いたままであることを求めます。

呼び出しは 1 つの形でだけ読みます。名前を先頭に置き、その後にジェネレーターが受け付けるフラグを並べます。値は `=` の後か次の単語に書き、真偽値のフラグの後には別のフラグを置くか何も置きません (`guren make:job SendDigest --module billing --force`)。それ以外の書き方や引用符があれば、何も宣言しません。`plan:scaffold` や別のコマンドも同じパスに書くとき、開いている別の計画が同じパスを主張するときも宣言しません。

ブループリント、`make:auth`、`make:feature` が書くものは `medium` のままです。これらは計画の要素より多くのファイルを書きうるので、開いている計画のどれかがこうしたコマンドを持つ間は、どのコマンドのファイルも宣言せず、開いている別の計画のファイルも宣言しません。

計画が `plan:scaffold` やこうしたコマンドで追加したモデルとコントローラーのファイルを後のタスクが編集するとき、そのタスクの base にはもうファイルがあります。`change:lane` は次の 2 つがそろうと、その編集を計画による追加として読み、同じ検査を当てます。1 つ目は、マージベースまでの履歴で計画の承認ファイルを足した最新のコミット（squash したかどうかによらず、計画の PR）にそのファイルが無いことです。2 つ目は、すべてのルートのセキュリティ記録を省略なしで比べられ、どのアクションも読めたことです。記録に入るのは、アクションの `authorize()`、`can()`、`validateBody/Query/Params()`、`auth.userOrFail()` の呼び出しです。アクションが手で書いたチェック（スキーマを直接 parse する、`if` で所有者を比べる）は記録に入らないので、消しても記録は変わりません。追加のときに本体を読まないのと同じ扱いです。モデルの編集を `audit-warn-changed` として報告するのは、`guren audit` のモデルの規則が警告するときだけです。具体的には、`fillable` が無くなったとき、ユーザーのテーブルを参照する列を fillable にしたとき、パスワード、secret、token のような名前の列をシリアライズするようにしたときです。それ以外の列を fillable にしたり hidden から外したりした編集と、モデルの scope、relationship、casts は読みません。それ以外の編集は `medium` のままです。Policy の編集は `policy-changed` になります。バリデーター、Resource、副作用の編集も同じで、ルートがバリデーターを記録に残らない形（手で parse するなど）で使うことがあるためです。

変更で消したソースファイルは、ほかの事実が受け持たなければ `source-removed`（`medium`）です。1 つの開いた計画がそのパスを受け持つ要素を `drop` していれば、`file-removed`（`low`）になります。対象はプロジェクトのルートにあるモデル、Resource、コントローラー、副作用で、`plan:scaffold` が書くのと同じパスにあるものです。base のファイルはそのクラスだけ（import、型の宣言、クラス本体）でなければならず、static ブロック、デコレーター、計算されたメンバー名、何かを呼ぶ static の初期化も認めません。継承元は名前か、名前だけを渡すパッケージの関数の呼び出し 1 つ（`defineModel(posts)` など）に限ります。2 つ目のクラスや登録があると、読まれないまま一緒に消えるためです。また、そのファイルは計画の承認ファイルを足した時点ですでにあったものでなければなりません。値のために import しているアプリ内のモジュールは、ほかのファイルからも import されている必要があります。そうでないと、そのモジュールのトップレベルの処理が走らなくなるためです。head に、同じ名前で拡張子の違うファイルや `.d.ts`、index か `package.json` を持つディレクトリが残っていないことも条件です。残っていると、import がそちらに解決されるためです。計画の scaffold やコマンドが同じパスに書くファイルは宣言しません。消したファイルをまだ import しているところがあれば gate で失敗し、削除で弱まるルートや検証は、それぞれ別の事実になります。Policy の削除は `policy-removed` の `high` のままです。
