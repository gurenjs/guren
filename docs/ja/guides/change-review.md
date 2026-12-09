# 変更のレビュー

`bunx guren add review` を実行すると、人が読む前にプルリクエストを判定する GitHub のワークフローが入ります。変更ごとに、レビューで気にすべき事実(マイグレーション、Policy の確認が外れたルート、新しく出た依存の脆弱性情報など)と、その事実が決めるレビューのレーンの下限(`low`、`medium`、`high`)を記録します。ワークフローは次の表の最初の 4 つの `change:*` コマンドを実行し、どれも手元で実行できます。`change:stats` は、線から出てきた結果を後から数えるコマンドです。

| コマンド | 役割 |
|----------|------|
| [`change:lane`](#changelane) | 2 つのコミットの間の変更を読み、事実とレーンを出力する |
| [`change:evidence`](#changeevidence) | CI が実行するコマンド。gate とレーンの判定をまとめ、ジョブの要約用のファイルに書き出す |
| [`change:records`](#changerecords) | `change:lane` が比べる、ルートごとのセキュリティ記録を出力する |
| [`change:policy`](#changepolicy) | `REVIEW.md` の生成ブロックを作り直す |
| [`change:stats`](#changestats) | 期間内の revert、閉じた計画、免除(waiver)、教訓を数え、`--remote` では下限とレーンのラベルを比べる |
| [`sweep`](#sweep) | 書き込みをしない確認をまとめて読み、`--file` では指摘の種類ごとに issue を 1 つずつ管理する。`--numbers` では前月の数字も読み、`--file` と一緒なら固定 issue 1 つに残す |
| [`release:check`](#releasecheck) | デプロイの前に実行する。prototype の fixture に残ったルートで本番の起動が拒否されるなら、デプロイを止める |
| [`release:record`](#releaserecord) | デプロイごとの記録を書く。コミット、前回のリリースからのプルリクエストとマイグレーション、prototype の fixture に残ったルート、デプロイ後のランドマークの確認を残す |
| [`make:lesson`](#教訓) | レビューする人とエージェントが読む教訓を記録する |

プルリクエストは次の順に判定されます。

```mermaid
flowchart LR
  Push["プルリクエストの<br/>push"]
  Facts["事実: git のオブジェクト<br/>両側の audit<br/>脆弱性情報"]
  Plans["開いた計画が<br/>宣言した事実を下げる"]
  Policy["guren.review.ts が<br/>上げ下げする"]
  Floor["下限:<br/>最も高いレーン"]
  Holds["保留: gate、<br/>計画、ブラウザの実行"]
  Verdict["low の対象:<br/>下限が low で保留なし"]

  Push --> Facts --> Plans --> Policy --> Floor --> Verdict
  Push --> Holds --> Verdict
```

## ワークフローを導入する

```bash
bunx guren add review
```

`add review` は Change ワークフローを入れます。このワークフローは、すべてのプルリクエストと `main` への push で `bunx guren change:evidence` を実行します。GitHub はリポジトリの直下にあるワークフローしか読まないので、対象はリポジトリの直下にあるアプリケーションで、その下の階層にあるアプリケーションでは実行を断ります。書き出すファイルは 8 つで(ハーネスに Cursor が入っているアプリでは `APPROVAL_POLICY.md` と `.cursor/BUGBOT.md` を加えた 10 個)、どれも 1 回だけ書き、すでにあるファイルは `--force` を付けない限り再実行しても変えません。`--force` を付けても `REVIEW.md` だけは置き換えません。

- `guren.review.ts`(レビューのポリシー。後述)。
- `REVIEW.md`。Claude Code Review が読むファイルで、レビューする人に向けたルールと、`bunx guren change:policy` がアプリケーションから生成するブロックが入ります。ブロックには、`change:lane` が常に `high` にするもの、機密の列を持つモデル、データを変えるルートと通るミドルウェアやアクションが名前を出す Policy(Policy が実際に確認されている保証ではなく、どこを読むかの手がかりです)、エージェントが呼べるルートと公開先が並びます。一度できたあとは、`change:policy` が生成するブロックだけを書き換えます。アプリケーションを読み込めないときは書きません。何も読めていないブロックが、最新の内容のように見えてしまうためです。
- `.github/workflows/change.yml` は、プルリクエストの head のコミット(GitHub のマージコミットではない)を履歴ごとチェックアウトし、どのブランチにも残っていない base(force push の後など)も取得して証拠を集めます。プルリクエストの base を付け替えたときも実行し直します。マージベースの記録は、既定のブランチへの push で走った実行が保存したものだけを `actions: read` の権限でダウンロードし、`--base-record` に渡します。プルリクエストはこの記録を書けないからです。そのうえで `evidence.md` をジョブの要約に足し、`record.json` を `guren-record-<head の SHA>` としてアップロードします。Dev Center の change ページが読む `change.json` も、`guren-change-<head の SHA>` として 30 日間アップロードします。中身は fact と読む順のリストで、コマンドの出力と hold のメッセージは入れません。このステップより前に書いたワークフローには、次のステップを手で足せます。

```yaml
      - name: Change
        if: ${{ !cancelled() && hashFiles('.guren/evidence/change.json') != '' }}
        continue-on-error: true
        uses: actions/upload-artifact@v7
        with:
          name: guren-change-${{ env.HEAD }}
          path: .guren/evidence/change.json
          retention-days: 30
          overwrite: true
```

実行の中で計画の screens の pages ステップが検証を通ると([画面先行](./implementation-plan-format.md#画面先行))、その `build:prototype` が書いた `dist/prototype/` を証拠の Prototype の節に書き、ワークフローがそのディレクトリを `guren-prototype-<head の SHA>` として 30 日間アップロードします。ダウンロードしたディレクトリを静的に配信すれば、データベースを読む前の画面を歩けます。このファイルはリポジトリのワークフローの実行を読める人なら誰でもダウンロードでき、Vite はビルドが受け取った `VITE_*` の値を JavaScript に書き込むので、秘密の値はそこに置かないでください。`prototype.outDir` で別のディレクトリを指定しているアプリでは、アップロードされません。

ジョブは gate が失敗したときだけ失敗します。失敗したときも要約と記録は残り、アップロードの失敗でジョブは失敗しません。ランナーから npm のレジストリに届かないときは、証拠のステップに `--no-deps` を足します。
- `.github/workflows/sweep.yml` は、毎週月曜と手動の実行で `bunx guren sweep --file --numbers` を実行します。権限は `issues: write` と、プルリクエストとワークフローの artifact の読み取りで、履歴はすべて取得します([`sweep`](#sweep))。
- `.github/workflows/deploy.yml` は、指定した環境(既定は `production`)へ手動の実行でデプロイします。デプロイの前にリリースを確かめ([`release:check`](#releasecheck))、そのたびにリリースの記録を残します([`release:record`](#releaserecord))。Deploy のステップは仮のもので、自分のデプロイのコマンドに置き換えるまでは失敗します。
- `.github/pull_request_template.md` は、issue と計画を求め、プルリクエストに表示される文で、レビューする人に `lane:` ラベルを 1 つ付けてもらいます。ラベルには、ワークフローが出した下限とは別に、レビューする人自身が必要だと考えたレビューの重さを選びます。`gh pr create --body` で作ったプルリクエストはテンプレートを使わないので、ジョブの要約にも同じ依頼を出します。
- `.github/ISSUE_TEMPLATE/feature.md` と `defect.md`。
- エージェントのハーネスに Cursor が入っているアプリ(`bunx guren agent:init --target cursor`)では `APPROVAL_POLICY.md` も書きます。Cursor の PR Routing & Approval が読むファイルで、Change の証拠が `eligible for low` のプルリクエストだけを承認するように指示します。このとき `change:policy` は `.cursor/BUGBOT.md` も保ちます。Bugbot がレビューのたびに読み込むファイルで、中身は REVIEW.md と同じブロックです。書いたルールも含めたファイル全体が Bugbot の読む 30,000 文字を超えるときは、常に人が読むものだけに絞ります。それでも超えるときはどちらのファイルも書かずに止まります。

ラベルは先に作っておかないと選べないので、コマンドは `gh label create` の 3 行を出力します。Change ワークフローは scaffold の `ci.yml` と同じ gate を実行します。`ci.yml` に `bunx guren gate` のステップが残っているときはそのことを知らせるので、Change ワークフローがプルリクエストで通ったら、そのステップは消してかまいません。

あわせて、`dev` スクリプトに `GUREN_DECISIONS=1` を足す案内も出ます。足すと、開発サーバーがマウントする Dev Center から計画の承認、プルリクエストのレビュー、issue の整理ができるようになります（[Dev Center](./application-diagnostics.md#dev-center)）。コマンドがこのフラグを書き込むことはなく、スクリプトにすでにあれば案内は出ません。

## `REVIEW.md` を最新に保つ

ルート、Policy、モデル、教訓、`guren.review.ts` を変えたら `bunx guren change:policy` を実行します。`--check` を付けると何も書かず、ブロックが古いときは終了コード 1 で終わります。アプリケーションを読み込めないときは、どちらも書かずに終了コード 1 で終わります。

ブロックの内容は、アプリケーションを env ファイル(`.env` など、Bun が読み込み、git に入れないファイル)なしで登録した結果なので、手元でも CI でも同じになります。アプリケーションのディレクトリと、コマンドを実行したディレクトリにある env ファイルが設定する値は、どの `NODE_ENV` のものでも外します。シェルが別の値で export した変数はそのまま効きます。ただし、env ファイルが別の変数を展開して作る値(`${PORT}` など)は、展開した結果にかかわらず外します。

`change:evidence` も `REVIEW.md` があれば同じ確認を行い、ブロックが古いとき(`review-doc-stale`)と、確認のためにアプリケーションを読み込めないとき(`review-doc-unchecked`)は変更を保留にします。workflow は失敗させません。`change:lane` は、生成されたブロックも含めて `REVIEW.md` の編集をすべて `high` にします(`BUGBOT.md`、`APPROVAL_POLICY.md`、`.cursor/approval-policies/` も同じです)。レビューする人はファイル全体を読み、変更の中でブロックをアプリケーションと照らし合わせるものがないためです。

## レビューのポリシー

`guren.review.ts` を置くと、`change:lane` と `change:evidence` が変更に付けるレーンを調整できます。

```ts manual
import { defineReviewPolicy } from '@guren/cli/review'

export default defineReviewPolicy({
  approvals: { low: 0, medium: 1, high: 2 },
  paths: { high: ['app/Billing/**', 'config/session.ts'], medium: 'config/**' },
  facts: { 'agent-tool': 'high', 'schema-changed': 'low' },
  identities: 'auto',
  merge: { low: 'person' },
})
```

- `paths` は、一致するパスに触れた変更の下限を決めます。パスはアプリケーションのルートからの相対で、`*` は 1 階層の中、`**` は何階層でも一致し、どちらも含まない glob は CODEOWNERS と同じくファイルかディレクトリを指します。それ以外の書き方(空の区切り、`.` や `..` の区切り、波かっこ、角かっこ、`?`、`@(a|b)` のような extglob)は、何にも一致しないまま受け入れるのではなく、ポリシーを読めないものとして扱います。一致した glob ごとに `review-path` の事実が 1 つ付きます。
- `facts` は事実ごとのレーンを決めます。どの事実でも上げられます。下げられるのは計画で宣言できる事実だけで、宣言したときと同じところまでです。`schema-changed`、`migration`、`file-added`(ソースファイルの追加と、計画による追加として読んだ編集。後者には `source-edited` に設定した引き上げも効く)、`policy-added`、`file-removed`(計画が宣言した削除。`source-removed` に設定した引き上げも効く)、ルートの事実(`route-added`、`route-changed`、`route-removed`、`agent-tool`)、アプリケーションのエントリの配列の事実(`provider-added`、`config-added`)、`env-added`、ナビゲーションの事実(`nav-added`、`nav-changed`、`nav-removed`)は `low` まで、`policy-changed` と `dependencies-changed` は `medium` までしか下げられません。常に high の事実(gate の入力、破壊的なマイグレーション、受け入れテストの編集、audit の失敗など)、それ以外の既存のソースの編集、ソースでないファイルの追加、スキーマのテーブルの中の関数とテーブル以外のコードの変更は下げられません。ポリシーで変えた事実には、レポートで `lowered by guren.review.ts` か `raised by guren.review.ts` と表示されます。
- `approvals`、`review`、`identities`、`merge` は、レーンごとの承認とマージの仕方を書く項目です。まだ強制はしません。`evidence.md` には、下限のレーンで必要になる承認の数が出ます。

適用するのはマージベースにあるポリシーです。`guren.review.ts` を編集するプルリクエストは編集前のポリシーで判定され、編集した内容はマージした後から効きます(gate の入力なので、その変更自体は `high` です)。このファイルは実行せずにデータとして読むので、値はすべてその場に書きます。変数、スプレッド、関数の呼び出し、知らないキー、許されていない引き下げが 1 つでもあると、ファイル全体を読めないものとして扱います。読めないポリシーは一切適用されず、変更は `high` に保留され、理由が「Not judged」に出ます。ポリシーが上げているレーンを見落とさないためです。

## `change:lane`

```bash
bunx guren change:lane --base 9f2c1ab --head 4e7d0c3
```

`change:lane` は、2 つのコミットの間の変更から事実を読み取り、レビューのレーンの下限(`low`、`medium`、`high`)を出力します。作業ツリーは読まず、git のオブジェクトから gate の入力、計画の記録、マイグレーション、スキーマのテーブル、受け入れテスト、Policy、依存を読みます。`--base` と `--head` にはコミットの SHA を渡し、両者のマージベースから先を変更として扱います。レーンが何であっても終了コードは 0 で、`--json` を付けるとバージョン付きのレポートを出力します。

### 変更の両側の audit

変更の両側で audit も実行し、base に無かったものを報告します。対象は、audit の失敗、レスポンスに出る機密の列、CSRF の免除、無効にされたセキュリティの既定値、変更が編集したモデルで新しく出たか、新しい列を挙げるモデルの規則の警告(`mass-assignment`、`owner-fillable`、`hidden-columns`)、抑制された指摘です。そのために各コミットを一時ディレクトリに展開し、手元の install を使って `guren audit` を走らせるので、コマンドを実行したシェルの環境変数のもとでアプリケーションのコードが読み込まれます。

コミットの lockfile がインストール済みのものと違うとき、何もインストールされていないとき、リポジトリ内のパッケージがインストールされているとき(ワークスペースのメンバー、`link:` や `file:` の依存)、コミットがアプリケーション内に symlink を持つときは audit を行いません。`--no-audit` でこの手順を省けます。

### 計画が宣言する事実

承認済みの計画が宣言している事実は、宣言どおりのレーンになります。計画が今のハッシュで承認されていて閉じておらず、変更が計画の記録を書いていなければ、次のものが `low` になり、事実の横に計画と要素が表示されます(`declared by docs/plans/comments/plan.json#model.comment`)。

- **ファイル。** 計画が追加する要素のために `plan:scaffold` が書くソースファイルの追加で、そのパスにあり、scaffold 自身の出力と同じ名前を export しているもの。Policy の Provider は scaffold が書くものと同じでなければならず、Policy とコントローラのファイルは import、型、クラスだけを持ち、クラスは scaffold が import する基底クラスを継承し、計画した ability やアクション以外のメンバーを持たないことが条件です。
- **テーブル。** 計画が追加するモデルのテーブルの追加で、列、デフォルト値、キー、インデックスを含めて、scaffold がそのスキーマに書くとおりに宣言されているもの。この場合、テーブルの中にあってスキーマの読み取りが追わないコード(`sql` のデフォルト値、インデックスのコールバック)も scaffold が書いたものとして扱い、それだけで `db/schema.ts` が `medium` になることはありません。テーブルを並べたオブジェクトにそのテーブルを足しても同じですが、そこからテーブルを外すと `medium` になります。
- **マイグレーション。** 追加したマイグレーションも、計画が追加するテーブルを drizzle-kit が書く形の文で作るだけなら `low` になります。ファイル全体としても、drizzle の migrator が `--> statement-breakpoint` で切り分けたときの各部分としても読みます。条件は、各 `CREATE TABLE` が計画どおりの列だけを持ち、各列の型、NULL の可否、キー、デフォルト値も scaffold の builder が書くとおりであることです。計画した一意制約、インデックス、外部キー(削除時の動作を含む)はそれぞれのテーブルの後にちょうど 1 回ずつ書かれ、それ以外は書かれていないことも求めます。さらに、フォルダには `migration.sql` と `snapshot.json` があってそれ以外はなく、snapshot が前のマイグレーションの snapshot に SQL が作るものを足しただけになっていなければなりません。

### ルートの事実

両側のセキュリティ記録を比べられたとき(後述)は、ルートの変化も事実になります。head が登録していて base に対応するルートがないものは `route-added`、どの head のルートとも対応しない base のルートは `route-removed`、対応したルートで記録のどこかが変わったものは `route-changed`、`.agent()` が付いた、変わった、外れたルートは `agent-tool` で、どれも `medium` になります。

追加したルートは、計画がプロジェクトのルートに同じメソッド、パス、名前で追加していて、記録が計画どおりなら `low` になります。記録が計画どおりとは、アクションが scaffold の書くコントローラのファイルが export する計画どおりのもので、middleware が名前で計画どおり(`auth` はユーザーを必須にするもの)であり、バインディング(モデルのファイルと export で比べる)と agent のメタデータも計画どおりで、各契約が計画したモデルの validator ファイルにある計画どおりの export で、描画したスキーマのキー、型、必須の指定、ルールが `plan:status` の判定で計画どおりであり、計画した Policy の ability をその Policy のモデルについて `authorize()` に渡していて(アクションへのルートがどれも 1 件のレコードをバインドするなら `[Model, record]`、そうでなければそれかクラスそのもの)、その呼び出しがアクション本体の文として await されていて、コントローラがそのモデルを同じ名前のままモデルのファイルから import し、ほかでその名前を束縛していないことです。

- 登録済みの別のルートと同じ名前を持つルートは宣言しません。
- `--mount` は scaffold のルートを先に登録するので、後に登録された、この変更が追加したのではない同じメソッドか `ALL` のルートに、同じリクエストが当たりうるパスがあれば宣言しません。
- バインディングは検索列まで読むので、計画した `key` はその列と照合し、計画にない列の指定はルートの変更として出ます。古い `@guren/core` では列が読めないので、バインディングは宣言しません。
- scaffold が書くルートファイルは、head のモデルと validator のファイルを前提に scaffold が書くとおりなら `low` になります。ルートのエントリの編集は、`plan:scaffold --mount` が書くとおりで、マウントしたファイルが scaffold の書いたままであり、変更のルートの事実がすべてそのファイルのルートの宣言済みの追加で、それぞれ 1 回ずつであれば、それだけで変更を `medium` にすることはありません。ただし、マウントしたファイルが設定する alias を別のルートが直接またはグループ経由で使っていて、エントリの registrar の最上位の文が呼び出しの後でその router に同じ alias を設定していないときは、編集を残します。
- `authorize()` の呼び出しは、アクションの本体の文として await され、その前に return しうる文がないものに限ります。エントリは書かれたとおりに読むので、実行されないエントリの文も同じように読めます。宣言したルートがあるときは、レポートにそのことを書き添えます。

`screens` タスクが prototype のフィクスチャに登録したルート([画面先行](./implementation-plan-format.md#画面先行))に、変更がアクションを与えると `route-changed` になります。記録が上の追加したルートと同じく計画どおりで、名前、メソッド、パスがフィクスチャのときと同じで、base に同じ名前の別のルートがなければ `low` になります。そのルートはフィクスチャのときから同じリクエストに応えていたので、重なりの規則は当てはめません。フィクスチャのルートは何も確かめないアクションとして記録するので、昇格は確認が増えた変更として比べられ、逆にフィクスチャへ戻すと `authorization-removed` と `validation-removed` になります。

- ルートファイルの編集がルートの昇格だけなら、それだけで変更を `medium` にすることはありません。昇格とは、`prototype` のハンドラを `[Controller, 'action']` に置き換え、`bind` オプション(モデルか `[Model, 'column']`)と、リテラルと名前だけを持つ `agent` オプションか `.agent()` の呼び出しを足し、そのコントローラとバインドするモデルを、解決すると `app/Http/Controllers/` か `app/Models/` に入るパスから import し、どのルートも使わなくなった `prototype` の import を外すことです。昇格のそれぞれが、そのメソッドとパスで宣言された `route-changed` 1 件に対応している必要があります。

別の開いている計画も同じファイルやテーブルを対象にしているときは、レーンを変えません。

### アプリケーションのエントリ、環境変数、コマンド

- アプリケーションのエントリ(`src/app.ts`、なければ `app.ts`)の編集が、`createApp()`(`@guren/core` から import してモジュールの最上位で呼ぶもの)のオブジェクトの `providers` と `config` の配列に名前を足し、それを束縛する import を足すだけなら、足した項目ごとに `provider-added` か `config-added` の事実になり、どれも `medium` になります。ファイルのほかの部分も変わっていれば `source-edited` のままです。オブジェクトにスプレッド、計算されたキー、`__proto__`、配列と同じ名前のメソッドやアクセサがあるときと、足した import がファイルのほかの箇所で読んでいる名前を束縛するときも `source-edited` のままです。
- Provider は、エントリが `plan:scaffold` が 1 つの scaffold ステップの Provider について書くとおりで、Provider とそれが登録する Policy が計画どおり(Provider はファイル全体、Policy は計画した ability)なら `low` になります。宣言したファイルの隣に拡張子だけ違うファイル(`P.ts` に対する `P.js` など。Bun はこちらを実行する)があるときは、宣言どおりとは扱いません。
- 開いている計画の `providers` や `config` の要素が足す項目は、それが要素のファイル(`app/Providers/<className>`、`config/<name>`)の default import で、足す計画が 1 つだけなら `low` になります([Provider と config](./implementation-plan-format.md#provider-と-config))。
- `config/env.ts` の `defineEnv()` に足したキーは `env-added`(`medium`)で、開いている計画の `env` の要素がそれを足していて、宣言が要素の書いたとおりなら `low` になります([環境変数](./implementation-plan-format.md#環境変数))。
- `config/navigation.ts` のエントリーの追加、変更、削除は、`can` のモデルの import のほかにファイルを変えていなければ、`nav-added`、`nav-changed`、`nav-removed`(`medium`)です。開いている計画の `navigation` に、そのルートで同じ変更の要素があり、書いたとおりなら `low` になります([ナビゲーションのエントリー](./implementation-plan-format.md#ナビゲーションのエントリー))。
- 開いている計画の `make:*` コマンドが書いた追加ファイルは、ジェネレーターが書いたままなら `low` になります。そのクラスを、コマンドと同じモジュールで計画が追加する要素が受け持つなら、その要素の検査を通れば `low` になります。Provider とルートファイルは、いつもジェネレーターが書いたままであることを求めます([コマンド](./implementation-plan-format.md#コマンド))。

### `medium` のまま残るもの

開いた計画の `alter` や `drop` のルートが述べる範囲を超えたルートの変更と削除、それ以外のことをするマイグレーション、既存のテーブルの変更、開いた計画の `drop` 要素が受け持たないファイルの削除、ブループリントや複数のファイルを書くジェネレーターが書いたもの、Policy の編集は、今のところ `medium` のままです。同じ計画の前のタスクが追加したモデルとコントローラーのファイルの編集は、計画の承認の記録を足したコミットにそのファイルが無く、すべてのルートのセキュリティ記録を比べられたときに、その計画による追加として読みます。

### 依存の脆弱性情報

依存に触れた変更では、変わったファイルごとにそれを管理する `bun.lock` を探し、両側で `bun audit` も実行します。インストールはせず、問い合わせるレジストリは base の `.npmrc` が指すものにし(環境変数によるレジストリの上書きは外す)、両側とも今日時点の脆弱性情報で比べます。head にあって base に無い脆弱性情報は `dependency-advisory` として常に `high` で報告します。`--no-deps` でこの手順を省けます。

`bun.lock` が変わっていないマニフェストの変更、バイナリの `bun.lockb`、依存があるのに `bun.lock` が無い base、`bun audit` が警告を出したスキャン(問い合わせを飛ばしたレジストリがある)は判定できないものとして並べます。`.npmrc` は、インストール先のレジストリを決めるので、どこにあっても gate の入力として扱います。

### セキュリティ記録

同じ 2 つの展開先でルートごとのセキュリティ記録(`guren change:records`)も読み、base と head をルートごとに比べます。ルートはコントローラのアクションで、見つからなければメソッドとパスで対応させます。

- middleware の鎖からガードが外れたとき、アクションから `authorize()`/`can()` や `auth.userOrFail()` の呼び出しが消えたとき、`authorize()` がアクションのたびには実行されなくなったとき(条件の下、return しうる文の後、`try` の中、`void` や `.catch()` の後ろ、ヘルパーの中に移ったとき)は `authorization-removed` になります。もとからそうでなかった呼び出しは、後の文が呼び出しや拒否の扱いを決めることがあるので、アクション全体で比べます。契約のスキーマや validate の呼び出しが消えたときは `validation-removed` になり、どちらも常に `high` です。
- base と比べて強弱を決められない記録(鎖の順番の入れ替え、capability を持たない middleware の削除、別の ability や対象(対象のクラスは import と再 export をたどって宣言しているファイルまで読むので、別のファイルの同名クラスは別の対象になる)、別の validator への差し替え、キーや制約が減ったスキーマ、アクションが validate に使うスキーマの宣言の変更、読めなかったアクション)は判定できないものとして `high` で並べます。変更のせいで head が読めなくなった場合も `high` になります。ガードや制約が増えただけの記録は事実になりません。
- 名前を決められない呼び出し(実行時に組み立てる ability、手で問い合わせる gate、その場で書いたスキーマ)は、アクションの本文とその引数から辿れる宣言のダイジェストで比べるので、そのソースが変わったときだけ強弱を決められない扱いになります。引数がアクション内のローカル変数のときは本文が参照するもの全部に、継承したアクションは `extends` で辿れるクラス文に広げて比べます。そのため、ガードが変わっていなくても、それらが変われば強弱を決められない扱いになることがあります。継承したアクションが別のファイルで参照するスキーマや ability は辿りません。`./` と `@/` 以外の別名を通した import は、指定子の文字列だけで比べます。インラインのルートハンドラの中身は読みません。

この install から base を組み直せないときは、`--base-record <file>` に、以前の `change:evidence` がマージベースについて書いた `record.json` を渡せます。その記録と、head だけを読んだ記録とを比べます。別のコミット、別の形式、別のデプロイ先、別の `NODE_ENV` の記録は比べずに判定しなかったものとして並べ、比べられる記録を書くにはどの実行をやり直せばよいかも示します。別のバージョンの `@guren/cli` やフレームワークが書いた記録は比べたうえで、そのバージョンを結果に添えます。

### 判定しないもの

読まないもの(この install から base を組み直せず、保存された記録もないときの記録、スキャンできなかった脆弱性情報、audit できなかった側)は「Not judged」に並び、下限は `medium` 以上になります。

## `change:evidence`

```bash
bunx guren change:evidence --base 9f2c1ab --head 4e7d0c3
```

`change:evidence` は、CI で gate の代わりに実行するコマンドです。`guren gate --deps` を実行し、`change:lane` と同じ判定をしたうえで、`evidence.json`、要約した `record.json`、ジョブの要約用の `evidence.md` をアプリケーションの `.guren/evidence/`(または、コマンドを実行した場所から見た `-o <dir>`)に書き出します。gate が失敗したときだけ失敗し、書き出せなかったファイルは標準エラーに出すだけで終了コードを変えません。

証拠から確かめられなかったことは保留として記録します。

- 失敗した gate
- `--head` にない、gate の実行中に移動した、または追跡中のファイルに未コミットの変更があるチェックアウト
- gate の codegen が書き換えたコミット済みのファイル
- 読めなかった変更(浅いクローン)と、コミットを含まない変更(base より古い head)
- 変更が下にある計画が、下の表の条件を満たさないとき
- ページ、ルートファイル、翻訳カタログを変える変更で、ブラウザテストの結果が条件を満たさないとき（下で説明します）
- `REVIEW.md` があるときは、`change:policy --check` でブロックが古いと分かった場合と、その確認のためにアプリケーションを読み込めなかった場合

head にある閉じていない計画ごとに、`evidence.json` に計画の証拠を記録します。変更が含むタスクのステップは、チェックアウトを新しいクローンとみなして `plan:verify` で実行します。`.guren/plans/` の状態ファイルは読み書きせず、代わりに下の red run を最初の記録として渡します。あわせて、変更が含むタスクの振る舞いごとの red run（テストが実装より先に失敗したこと）も記録します。新しいクローンにはこの記録が無いので、変更のコミットから作り直します。変更のコミット（head にあって base のブランチに無いもの。merge コミットは除く）のメッセージがタスクのステップ id を書いていれば、そのタスクを変更が含むとみなします。`plan-implement` スキルのコミットの書き方です。`--no-audit` のときはテストを実行しないので、red run は観測しません。振る舞いは次のどれかになります。

- `exempt`: 計画が `alreadyHolds` の印を付けている。
- `landed`: merge base の時点で、id を題に持つテストが既にそのルートを呼んでいて（コマンドの振る舞いではコンソールコマンドを実行していて）、その時点の計画も同じ振る舞いを書いていて、変更がそのテストを書き換えていない。
- `reproduced`: そのテストが変更の中で最初に現れたコミットを取り出してテストファイルを実行し、その case がすべて失敗した。さらに、head を取り出したものでも実行し、同じ case（ファイルと題で照合）が通り、実行全体が 0 で終わった。取り出したコミットには、そのコミットの install（lockfile が違えば `bun install --frozen-lockfile`）と `codegen` を用意します。2 つのコミットの間で、case と、ファイルの import やほかのトップレベルのコードが変わっていないことも条件です。テストが別のファイルから import するヘルパーは比べません。
- `passed-before`: そのコミットで case が通ってしまい、テストが何も示していない。
- `unobserved`: それ以外。理由も記録します。そうしたテストのあるコミットが無い、現れた後でテストやそのファイルを書き換えた、ファイルに題がリテラルでないテストがある、そのコミットがソース（`app/`、`routes/`、`src/`、`config/`、`db/`、`resources/`）も含む、ファイルを読み込めなかった、codegen が失敗した、コミットを用意できなかった、head での実行で同じ case が通らなかった、のどれかです。

計画ごとに、次の表の条件を満たさない行があれば保留になります。

| 条件 | 保留 |
| --- | --- |
| 計画が今のハッシュで承認されていて、閉じていない | `plan-unapproved` |
| 変更が含むタスクのステップがすべて `verified` | `plan-step-unverified` |
| そのステップが、承認後に変わった前提（stale context）に依っていない | `plan-stale-context` |
| そのステップの要素が `verified` か `accepted` のどちらか（`waived` は人が読むので保留） | `plan-element-open` |
| 振る舞いの red run がすべて `reproduced`、`landed`、`exempt` のどれか | `plan-red-run-unobserved` |
| 計画を head で読めてチェックアウトの計画と同じで、ステップを実行でき、決定のログを読める | `plan-evidence-unavailable` |

プルリクエストのマージで承認する計画（`plan:approve --propose`）は、`.guren/plans/` をコミットしないので、CI には承認のキャッシュがありません。そこで `change:evidence` は、head にある提案中の計画ごとに、`plan:approve --from-merge` と同じことを `gh` で GitHub に問い合わせます。問い合わせは gate の前に行います。マージで承認されていれば、何も書かずにその実行の間だけ承認済みとして扱います。gate のチェックはこの計画を進行中として読み、ステップも承認済みの計画と同じく実行します。`evidence.md` には、承認したプルリクエストとレビューした人が出ます。GitHub で承認が確かめられない計画は `proposed` のままで、`plan-unapproved` の保留に理由が付きます。`--no-merge-approvals` を付けると問い合わせず、`change:lane` は `--merge-approvals` を付けたときだけ問い合わせます。`guren add review` が書くワークフローは `GITHUB_TOKEN` を渡し、`pull-requests: read` の権限を付けます。private リポジトリでレビューを読むにはこの権限が要るので、以前に書いたワークフローには追加してください。

コミットがどのタスクを書いているかにかかわらず、どのコミットもステップを書いていないタスクに変更が触れていれば `plan-tasks-unnamed` で保留にします。触れているとは、変更の事実がそのタスクの要素に宣言されているか、変更が足す・変える・消すテストファイルがそのタスクの振る舞いを持っていることです。どちらでも触れていない計画では保留にしません。ステップは gate の後にチェックアウトで実行するので、それでチェックアウトが動いたり、コミット済みのファイルが書き換わったりしたときも保留にします（`checkout-moved`、`plan-rewrote-tree`）。手元で `change:evidence` を実行すると、`db:migrate` も含めて手元で実行されます。新しいクローンには `.guren/plans/` の状態ファイルが無いので読まず、表の状態ファイルの行は決定のログについての条件です。`--no-audit` のときも gate は実行しますが、計画のステップは実行しないので、閉じていない計画があれば保留になります。`evidence.md` には、Plans の見出しの下に、計画ごとのタスク、ステップ、red run、残った要素を並べます。

ページ、ルートファイル、翻訳カタログを変える変更では、`playwright.browser.config.ts`（`guren add browser-tests` で作るもの）があるアプリの `test:browser` を 1 回実行します。`browser:record` が開いた実行記録の下で実行するので、設定がそこに `spec-report.json` を書きます。`evidence.json` の `browser` には、件数（`passed`、`failed`、`skipped`、`fixme`。再試行で通った flaky、失敗を期待したテスト、中断したテストは `failed` に数えます）と、変更が触れた機能のうち通るテストが無いものを記録します。機能はブラウザマップで求めます。生成されたスモークスペックの中に、今のマップどおりの題でその機能のテストがあり、それが通っていれば、確かめられたとみなします。ただし、ランドマークが 1 つのページだけを描画する機能に限ります。ルートファイルや翻訳カタログに触れた変更は、すべての機能に触れたとみなします。どの機能にも入っていないページを変えたときと、merge base の `docs/browser/` にあって head のマップに無い機能は、そのパスを記録します。次の場合に保留になります。

- `browser-failed`: 通らないテストがある。
- `browser-report-unavailable`: スクリプトが無い、終わらなかった、この実行の読めるレポートを書かなかった、失敗したテストが無いのに 0 以外で終わった、ブラウザマップを読めなかったか不完全だった。
- `browser-uncovered`: 触れた機能に通るテストが無い。ブラウザテストの設定が無いアプリもここに入ります。
- `browser-rewrote-tree`、`checkout-moved`: 実行がコミット済みのファイルを書き換えた、またはチェックアウトを動かした。
- `browser-evidence-unavailable`: `--no-audit` のとき。ブラウザテストは実行しません。

`e2e.browser.config.ts`（`guren add browser-tests --behaviours` で作るもの）もあるアプリでは、その後に、結果にかかわらず `test:behaviours:ci` を実行し、ランナーのレポートを同じ `cases` に数えます。結果は `.guren/browser/` の下の、この実行だけのディレクトリに書かせるので、アプリ自身の `.e2e/` はそのまま残ります。期待した失敗でなく通り、エージェントのステップがすべて録画から再生されたものを `passed` にします。`--strict-cache` でも、録画が無いステップはその場でエージェントが動くので、そうして通ったものは `failed`（`LIVE_STEP`）にします。生成したスペックが理由を付けて飛ばし、失敗した試行が無いものを `skipped` にし、それ以外は `failed` です。セットアップやフックの失敗、時間切れによる skip も `failed` です。通らなかったセットアップは記録しますが、振る舞いには数えません。読むのは、`report-1` で、この実行と同時に始まり、チェックアウトと同じコミットで、生成したスペックがすべて入っているレポートだけです。エラーで終わった実行も、示している失敗は読みます。`browser.behaviours` には、通らなかったスペックと、その試行が終わったときのコードを記録します。録画が再生できなくなった `REPLAY_STALE` と、モデルにログインしていない環境でステップがその場で動いた `MODEL_PROVIDER_FAILED` などです。通らないものがあれば `browser-failed`、レポートを読めなければ `browser-report-unavailable` で保留になります。behaviour spec は、機能が確かめられたかどうかの判定には使いません。どちらを実行するにもブラウザが要ります。`guren add review` が書く workflow は、`playwright.browser.config.ts` があればスペック用に Chromium を入れ（`playwright install --with-deps`）、`e2e.browser.config.ts` があれば behaviour spec のエンジン用にも入れます（`e2e-web install --with-deps`）。このエンジンは自分の版の Playwright を固定しているためです。これらのステップが入る前に書いた workflow には、ステップを足すか、`add review --force` で書き直してください。手元で実行すると、`browser:serve` が受け付けた手元のデータベースでアプリを動かし、セットアップがブラウザ用のアカウントでサインインします。`.guren/browser/` の下に Playwright が書く `spec-report.json` は伏せ字にしません。

`evidence.json` と `evidence.md` の先頭には、読む順のリストが入ります。low より上の fact ごとに、その指す先と、それが残す問いだけを並べ、ファイルのほかの部分は出しません。

| fact | リストに出るもの | 問い |
| --- | --- | --- |
| 既存のソースの編集 | 各 hunk の場所と、head でそれが入っている宣言(`DashboardController.index`) | この編集は作業の一部か |
| スキーマや migration の変更 | スキーマと migration の hunk の場所。drizzle-kit の snapshot は出さない | 計画が書き漏らしたのか、変更が足したのか |
| 追加されたファイル | パス、サイズ、export、それを import しているファイル | 宣言された作業の補助か |
| 削除されたファイル | 名前と、base でそれを import していたファイル | それを必要とするものが残っていないか |
| policy の変更 | 足された ability、消えた ability、書き換わった ability | 今は誰が何をできるか |
| 依存のファイルの変更 | 範囲(`package.json`、overrides を含む)か、ロックされたバージョン(`bun.lock`)が動いたパッケージと、前後の値 | 意図したものか |
| high の fact | hunk の場所(削除されたファイルは base 側)と、ファイルが持つ受け入れの id | high なので二人で読む |

並びは lane が先で、その中は計画の外の編集を、宣言で lane が下がったものより先に出します。そのあとはサーバーのコード、スキーマ、追加、削除、policy、依存の順です。2 種類の fact が同じファイルを指すときは、種類ごとに項目を分けます。リストが持つのは場所だけで、変わった行の中身は持たないので、変更が消した秘密の値が証拠のファイルに残ることはありません。変更から来た文字列は、`evidence.md` には文字として書きます。hunk は 1 ファイルあたり 8 件、項目は 200 件まで出し、それを超えた分は数だけを示します。最後に、載せなかった low の fact の数を付けます。GitHub Actions では各箇所が head の行へのリンクになり(削除されたファイルはマージベースの行へ)、それ以外ではパスと行番号で出ます。`record.json` にはリストを入れません。リストを作れなかったときは、その旨を代わりに出します。

下限が low で保留がなければ low の対象になります。失敗したコマンドが出力した認証情報(URL のユーザー情報、秘密を表す名前の `NAME=value`)は、どのファイルでも伏せ字にします。

`--routes` は gate に、`--base-record` は `change:lane` に渡し、`--no-deps` と `--no-audit` で依存の走査(gate のものと両側の脆弱性情報)と両側の audit を省けます。audit を省かなければ、変更がどこに触れていても `record.json` に head のセキュリティ記録が入り、後の変更はこれを基準の記録として読みます。`guren add review` が書くワークフローは、既定のブランチへの push で走った実行がマージベースについて保存した記録だけを取ってきて渡すので、別のブランチに積んだプルリクエストには読める記録がありません。`record.json` には、計画ごとの証拠とブラウザの集計も、id、状態、件数、コードだけで入ります。理由の文面やテストの題は入れません。`plans.status` は証拠を集めたかどうかを表します。集めたときは、変更が触れた計画ごとに、タスク、ステップの結果、red run の状態、残った要素、名前の出ないタスクへの接触の件数、証拠を集められなかったかどうかを記録し、ほかの計画は `untouched` に件数だけを残します。集めなかったとき（変更を読めない、`--no-audit`）は、閉じていない計画をすべて、集められなかったものとして並べます。`browser.coverage` は、`uncovered` の件数が何を数えたものか（マップで判定した機能、ブラウザテストの設定が無いアプリで変えたパス、何も判定していない）を表します。behaviour spec の失敗はランナーのコードごとに数え、それ以外の文字列は `UNKNOWN` として記録します。JSON のファイルは値ごとに伏せ字にするので、必ず JSON として読めます。

## `factory:status`

```bash
bunx guren factory:status
```

`factory:status` は、line の段階ごとに、その段階に要るものをアプリが持っているかを報告します。結果は `ready`、`partial`、`missing`、`unknown` のどれかで、読んだものと、その段階を進めるコマンドも示します。ファイルは書かず、結果にかかわらず 0 で終わります。review の段階では `change:policy --check` と同じくアプリを読み込むので、アプリの登録処理が動きます。

| 段階 | 読むもの | ready になる条件 |
| --- | --- | --- |
| intake | リポジトリの `.github/ISSUE_TEMPLATE/` にある `feature` と `defect`(Markdown でも issue form でもよい) | 両方あり、空でない(`guren add review` が書きます) |
| plan | `docs/plans/` と、ルートの `*.plan.json` | 計画のファイルがある |
| implement | エージェントのハーネスと、入っているエージェントそれぞれの `fix` スキル | 入っているどのエージェントにも `fix` スキルがある(`agent:init`、`agent:sync`) |
| verify | リポジトリの `.github/workflows/` にあるすべてのワークフロー | 有効なステップの `run:` が `change:evidence` を呼んでいる。gate だけを呼ぶものは `partial` |
| review | `REVIEW.md` と、`change:policy` がその横で管理するファイル | `change:policy --check` が、生成ブロックをすべて最新と判定する。アプリが読めないときは `unknown` |
| merge | `guren.review.ts`。`--remote` では既定のブランチの ruleset とブランチ保護を `gh` で読む | ブランチへの変更に PR が要り、レビューのポリシーが読める。`--remote` が無いとき、`gh` やログインが無いとき、トークンでブランチ保護を読めないときは `unknown` |
| release | リポジトリの `.github/workflows/` にあるすべてのワークフロー | 有効なステップの `run:` が、このアプリケーションに対して `guren release:record --environment` を実行していること。対象のアプリケーションは sweep の行と同じように読みます。Deploy のステップがテンプレートの仮のままなら `partial` |
| operate | まだ読むものが無い | このバージョンでは常に `unknown` |
| maintain | リポジトリの `.github/workflows/` にあるすべてのワークフロー | 有効なステップの `run:` が、このアプリに対して `guren sweep --file --numbers` を呼んでいる(`--app`、同じ行の `cd`、ステップの `working-directory`、ジョブかワークフローの既定の作業ディレクトリで判断する)。`--numbers` なしの `--file` は月の数字を残さないので `partial`、`--file` なしの `guren sweep` は issue を作らないので、これも `partial` |
| learn | `docs/lessons/` | 教訓が 1 つ以上ある |

merge の段階では、ruleset を迂回できる人と、エージェントがオーナーのログインで PR を開いているかは読みません。オーナーのログインで開いた PR は、GitHub のネイティブな下限では止まりません。リポジトリのルートより下にあるアプリでは、GitHub が `.github/` をルートでしか読まないので、ルートに足すファイルを案内します。

`--json` で報告を JSON で出し、`--app` で、今のディレクトリ以外のアプリを指定します。Dev Center の line ページ(`/_guren/line`)には、`--remote` で読んだ同じ報告が出ます。

## `change:records`

```bash
bunx guren change:records --json
```

`change:records` は、`change:lane` が比べる、ルートごとのセキュリティ記録を出力します。中身は、鎖に載っている middleware とそれぞれが宣言する capability(認証、認可)、契約のスキーマとその元になった validator の export、バインディングと `.agent()` のメタデータ、アクションの `authorize()`・`can()`・`auth.userOrFail()`・validate の呼び出しです。

env ファイルを読まずにアプリケーションを introspect するので、アプリケーションのコードが動きます。provider が例外を投げたときは何も読みません。introspect が飛ばした処理(`createApp({ boot })` のコールバックや provider の `introspect()` フック)は記録と一緒に並べ、`change:lane` は両側に並ぶルートを比べたうえで、それを `medium` として報告します。`--json` でバージョン付きの形を出力し、アプリケーションを読めなければ終了コード 1 で終わります。

## `change:policy`

```bash
bunx guren change:policy --check
```

`change:policy` は、`REVIEW.md` のうち、レビューで必ず読むものを並べたブロックを、登録されたアプリケーションから作り直します(`browser:map` と同じくアプリを introspect します)。`REVIEW.md` が無ければ作ります。

`paths` を持ちエンティティを持たない stable な教訓もここに載せ、入っているエージェントごとに `lessons` というルール(`.claude/rules/lessons.md`、`.agents/rules/lessons.md`、`.cursor/rules/lessons.mdc`、`.github/instructions/lessons.instructions.md`)に書き出します。ルールの対象は教訓の glob に絞ります。glob はアプリケーションのルートからの相対で、モジュールの教訓も同じです。Cursor と Copilot は一覧をカンマでつなぐので、`{a,b}` の波かっこは展開して書きます。該当する教訓がなくなったら消します。同じ名前で自分が書いたものではないファイルがあれば止まり、書く教訓がないあいだはそのまま残します。

`guren:review` のマーカーの外は書いた人のものなので残し、安全に書き換えられないマーカーがあれば何も書かずに止まります。`--check` を付けると何も書かず、保つファイルのどれかが無いか古いときは終了コード 1 で終わります。

## `change:stats`

```bash
bunx guren change:stats --since 2026-11-01 --until 2026-12-01
```

`change:stats` は、git と `docs/` から読める線の結果を期間を区切って数えます。期間を指定しなければ、今までの 30 日です(`--until` の日時そのものは含みません)。

- アプリケーションに触れたコミットのうち、メッセージに `This reverts commit <sha>` を持つもの。コミットした日時で期間に入れ、戻したコミットも出します。両方の件名の末尾にある `(#N)` は、JSON では `pull` としても出します。
- 閉じた計画。`docs/plans/` にある閉じたときの文書を読み、計画を閉じたコミットの日時で期間に入れます。同じパスにあった下書きや、後からの閉じ直しで日時は動きません。まだコミットしていない閉じ方は別に挙げます。
- 計画ごとの決定ログにある免除。取った日時で期間に入れます。
- 作業ツリーにある今の時点での、状態ごとの教訓の数。stable な教訓のうち `enforcedBy` で確認の仕組みを指しているものの数と、`review:` の日付を過ぎた stable な教訓も出します。指している仕組みが実在するかは `check --docs` で確かめます。

git は日付として読めない文字列も日時として扱ってしまうので、どちらのフラグも ISO 8601 の日付か、タイムゾーン付きの日時だけを受け付け、それ以外は終了コード 1 で止まります。読めなかった履歴、閉じたときの文書、決定ログに加えて、shallow clone であることや、2 つの計画が同じ slug を使っていることも、0 件とは数えずに「Not read」の下に挙げます。何も書かず、アプリケーションのコードも実行せず、それ以外の終了コードは 0 です。`--json` を付けるとレポートを JSON で出します。

`--remote` を付けると、自分の `gh` を通して、期間内にマージされたプルリクエストも最大 100 件まで読みます。プルリクエストごとに、Change ワークフローが head に対してアップロードした `record.json`(`guren-record-<sha>`。Dev Center の inbox と同じ方法で探します)、`lane:low|medium|high` のラベル、レビューを読み、次のものを出します。

- 下限とラベルの表。下限が、人が必要だと判断したレビューと合っているかがわかります。
- 下限ごとの承認の数(作者以外の人のうち、承認か変更要求かを示した最新のレビューが、マージされた head への承認になっている人の数。末尾が `[bot]` のログインは数えません)、コードごとの保留、レビューの往復(changes requested の数に 1 を足したもの)。
- low レーンのまとめ。low の変更のうち、人が上のラベルを付けた数、changes requested になった数、revert された数です。
- 戻された変更のレーンごとの revert。戻されたコミットに GitHub が結び付けているプルリクエストを対象にし、期間より前にマージされたものでも、その record から読みます。revert された low の変更があれば、ほかの何よりも先に出します。
- low レーンを強制する既定の基準。4 週間以上の期間に record のあるプルリクエストが 50 件以上あること、revert された low の変更も high のラベルが付いた low の変更もないこと、medium のラベルが付いた low の変更が 20 件に 1 件以下であることを、条件ごとの数字と一緒に出します。revert された low の変更か、high のラベルが付いた low の変更が 1 件でもあれば、その時点で基準は満たしません。そうでなければ、次のどれかに当たるあいだは判定しません。期間内に record を読めないプルリクエストか `lane:` ラベルのないプルリクエストがある、上限で一覧が切れた、手元の履歴に revert が抜けているおそれがある(shallow clone か、期間内にマージされたプルリクエストを今のブランチが含んでいない)。

record が失効したもの、run が終わっていないもの、GitHub から取れなかったプルリクエストは、理由と一緒に読めなかったものとして数え、下限は付けません。GitHub で読めなかったものは、数字のあとに挙げます。record は一時ディレクトリにダウンロードしてから消すので、`--remote` を付けてもチェックアウトには何も書きません。`--remote` を付けなければ GitHub には問い合わせません。

## `sweep`

```bash
bunx guren sweep
```

`sweep` は、書き込みをしない確認のコマンドを順に実行し、見つかったものを種類ごとにまとめます。種類はコマンドごとに 1 つです。

| 種類 | 読むもの |
| --- | --- |
| dependencies | `guren audit` の依存の脆弱性情報(`deps:*` の指摘)。アプリが動く Bun のバージョンも含みます |
| harness | `guren agent:sync --dry-run`。インストールされた `@guren/cli` のテンプレートと違う、管理対象のハーネスのファイル |
| docs | `guren check --docs` |
| spec | `guren check --spec` |
| review | `guren change:policy --check` |
| line | `guren factory:status`。`missing` か `partial` の段階と、進めるコマンドがある `unknown` の段階 |

コマンドが例外で止まったときや、最後まで読めなかったときは、指摘なしとは扱わず、理由と一緒に読めなかったものとして挙げます。最後まで読めなかったときとは、依存のスキャンや Bun の版の確認が終わらなかった、`check --docs` がディレクトリを一覧できなかった、spec のビューを作り直せなかった、line の段階を読めなかった、といった場合です。`--file` を付けなければ何も書かず、終了コードは 0 です。`--json` を付けるとレポートを JSON で出します。

`--file` を付けると、自分の `gh` を通して、種類ごとに GitHub の issue を 1 つずつ管理します。ラベルは `guren:sweep` です。指摘のある種類は issue を開くか、すでに開いている issue の本文を書き直します。前回の実行になかった指摘があれば、本文で **new** と印を付け、コメントも足します。コマンドが最後まで報告できなかった種類も、そのことを書いて issue にします。そのとき読めなかった指摘は記録済みのまま残すので、次に最後まで読めたときに同じ指摘を new として知らせ直すことはありません。指摘がなくなった種類は、コメントを付けて issue を閉じます。issue は本文の先頭にある目印で見分けるので、同じタイトルで人が書いた issue には触れず、1 つのリポジトリに 2 つのアプリがあってもそれぞれ別の issue になります。同じ種類の目印を持つ issue が 2 つ開いていれば、古いほうを残し、新しいほうを重複として閉じます。

sweep 自身は何も直しません。issue は Dev Center の inbox に intake として届き、人が計画にするか、担当を決めるか、閉じます。ラベルが `guren:sweep` だけの issue は、まだ振り分けていないものとして数えます。`gh` で issue の一覧を取れなかったときや、書けなかった issue があったときは、終了コード 1 で終わります。

`--numbers` を付けると、前の暦月(UTC)を [`change:stats --remote`](#changestats) で数えた結果も出します。`--file` と一緒に使うと、その数字を 1 つの issue に残します。ラベルは `guren:sweep-numbers` で、作ったときに固定(pin)します。GitHub で固定できる issue は 3 つまでなので、固定できなかったときはそのことを出し、issue はそのまま残します。

issue の先頭には、floor が `low` と判定したのに revert された変更を、残っているすべての月の分まとめて並べます。その下は月ごとの表で、マージされたプルリクエストの数、記録を読めた数、floor ごとの数、revert の数、そのうち low だったものの数、閉じた計画、免除、low レーンの基準の判定、その月を最後まで読めたかを並べます。読めなかった数は 0 とは書かず、読めなかったと書きます。表の後には、前月の `change:stats` の出力をそのまま載せます。毎回の実行では前月の行だけを書き直し、それより前の行はそのまま残します。失敗した実行は同じ月の後の実行で埋まりますが、翌月の実行がどれも書けなかった月は抜けたままになります。書き直しで前より読めなかったものは、前の値を残します。具体的には、より多くの記録を読めた以前の実行の GitHub 側の数字(行に印を付けます)、一度並べた low の revert、履歴を読めなかったときの revert の数です。新しい月の行を足したときは、コメントで 1 回だけ知らせます。issue に残すのは 60 か月分と low の revert 100 件までで、本文が GitHub の上限を超えるときは、前月の全文、古い low の revert、古い月の順に削ります。レーンを自動で厳しくすることはありません。low の revert を見た人が `guren.review.ts` を編集します。この issue は作業を持たないので、専用のラベルにして inbox の intake には数えません。閉じると、次の実行で月の行がない新しい issue が作られます。

`guren add review` が書くワークフローは、ジョブのトークンで毎週これを実行します。手動の実行をどのブランチから始めても既定のブランチで動き、同時には 1 つしか動きません。このファイルができる前に `add review` を実行したリポジトリでは、もう一度 `add review` を実行すると追加されます。すでにあるファイルはそのまま残ります。`--numbers` ができる前に書いた `sweep.yml` には、このフラグに加えて、ジョブに `pull-requests: read` と `actions: read`、checkout に `fetch-depth: 0` を足す必要があります。足すまでは `factory:status` が `partial` と読みます。

## `release:check`

```bash
bunx guren release:check --json > release-check.json
```

`release:check` は、デプロイのワークフローがデプロイの前に実行するコマンドです。今確かめるのは 1 つだけで、本番の起動を拒否させる、prototype の fixture でまだ答えているルートです。`prototype: { inProduction: 'skip' }` の指定が見えるのは introspect したアプリだけなので、そこから読み、次の 4 つのどれかを返します。

- `none`: fixture に残ったルートはありません。provider やモジュールはルートファイルに書かれていないルートも登録できるので、ルートファイルの中身にかかわらずアプリを introspect します。introspect できなくても、`prototype` ハンドラーを渡しているルートファイルが無ければ結果は `none` のままです。そのため、アプリが import 時に読む値がデプロイの環境に無くても、prototype のルートが無いアプリのリリースは止まりません。
- `dark`: 残ったルートはどれも名前があり、`skip` で止められているので、本番の起動ではそれぞれ 404 を返します([prototype-first](./prototype-first.md))。
- `refused`: 本番の起動がこれらのルートを拒否するので、リリースを止め、ルートを並べます。
- `unread`: ソースはハンドラーを渡していて、アプリを introspect できませんでした。この場合もリリースを止めます。

本番の起動では走り、introspect では走らない登録(`createApp({ boot })` のコールバック、provider の `introspect()` フック)は、結果と一緒に名前を出すだけで、リリースは止めません。アプリは CI のランナーが登録するとおりに読むので、デプロイ先の設定でだけ登録されるルートは見えません。`refused` と `unread` のときは終了コード 1 で終わり、ファイルは書きません。デプロイ先のプロセスの `GUREN_PROTOTYPE_ROUTES=1` はチェックアウトからは見えないので、あえてそれを設定したサーバーでも止まります。`guren add review` が書く Deploy ワークフローは Deploy のステップの前にこれを実行するので、止まったときはデプロイが飛ばされ、その理由が記録に残ります。

## `release:record`

```bash
bunx guren release:record --environment production --previous-from deploy.yml --deploy-outcome success --doctor doctor.json
```

`release:record` は、デプロイのワークフローが残す記録を `.guren/releases/` に `release.json` と `release.md` として書き、Markdown を表示します。このディレクトリは自分自身を git から外します。書き出し先は `-o` で変えられ、`--json` を付けると記録を JSON で表示します。記録には次のものが入ります。

- チェックアウトしているコミット、環境、デプロイのステップの終わり方。終わり方は `--deploy-outcome` で渡し、`success`、`failure`、`cancelled`、`skipped` のどれかで、渡さなければ `unknown` です。
- 前回のリリース。`--previous-from <ワークフローのファイル>` を渡すと、そのワークフローの同じ環境への以前の実行のうち、自分の記録でデプロイが成功したと書いている最新のものを `gh` で読みます。`--since <sha>` を渡すと、そのコミットを前回のリリースとします。
- 前回のリリースからのコミットのうち、アプリケーションに触れる first-parent のコミット(最大 100 件)。`gh` が使えれば、各コミットのもとになったマージ済みのプルリクエストと、その Change の実行が上げた記録の下限と保留も読みます(`--no-remote` で GitHub を読まなくなります)。記録を読めなかったプルリクエストは、下限を付けずに読めなかったと書きます。
- 前回のリリースから追加されたマイグレーション。`db:migrate` と同じ破壊的なマイグレーションの規則で、ファイルから静的に判定します。外部キーは有効なものとして扱い、範囲内の前のマイグレーションが作ったテーブルでも損失を免除しません。失敗と記録されたデプロイでも、マイグレーションまでは済んでいることがあるためです。適用済みのマイグレーションの編集や削除は破壊的と数えます。マイグレーションはチェックアウトから読むので、コミットと違っていれば判定しません。影響は `none`、`additive`、`destructive` のどれかです。データベースは読まないので、前回のリリースがそれまでのマイグレーションをすべて適用していた場合に、このリリースで適用するはずのものを並べています。
- デプロイの前に `release:check --json` が書いた JSON(`--check`)から読んだ、prototype の fixture に残ったルート。止めたまま出したルートか、リリースを止めたルートを並べます。
- `browser:doctor --landmarks-only --json` が書いた JSON(`--doctor`)から読んだ、デプロイ後のランドマークの確認。機能ごとの結果を数えます。

`--since` を空にしたときと、ワークフローにその環境への以前の実行が無いときは、最初のリリースとして扱います。コミットは並べず、そのコミットのマイグレーションをすべて並べます。前回のリリースを読めなかったとき(`gh` が無い、実行の一覧を読めなかった、以前の実行の記録が 90 日を過ぎて消えたか上がっていない)は、最初のリリースとは扱いません。変更もマイグレーションも並べずに、その理由を書きます。前回のリリースのコミットがチェックアウトの履歴に無いときも同じです。prototype のルートがリリースを止めたときやその結果を読めなかったとき、ランドマークの確認が失敗したとき、判定できなかったとき、レポートを読めなかったときは、記録を書いたあとに終了コード 1 で終わります。

`guren add review` が書く Deploy ワークフローは、デプロイの結果にかかわらず、デプロイのあとで `--previous-from deploy.yml` とリリースの確認の結果を付けてこれを実行します。`release.json` は `guren-release-<環境>-<sha>-<試行>` という artifact として 90 日残り、`release.md` はジョブの要約に入ります。次のデプロイがこの記録を読むので、アップロードに失敗するとジョブも失敗します。以前の実行はタイトル `Deploy <環境>`(ワークフローの `run-name`)で探し、記録は最後の試行の artifact から読みます。デプロイが失敗した実行や取り消された実行は飛ばすので、次の記録ではその変更とマイグレーションをもう一度並べます。ランドマークを確かめるには、変数 `GUREN_RELEASE_URL` にデプロイ先のオリジンを設定します(環境ごとにもリポジトリ全体にも置けます)。設定しなければ、記録には確認をしなかったと書きます。マージのたびにデプロイするなら、`push` のトリガーのコメントを外します。このファイルができる前に `add review` を実行したリポジトリでは、もう一度 `add review` を実行すると追加されます。

## 教訓

```bash
bunx guren make:lesson "Load a comment through its post" --entity Comment --from 412
```

`make:lesson` は、教訓を採番付きファイルとして `docs/lessons/` に記録します。frontmatter にはルールを 1 行だけ書きます(`rule:`。`--rule` を省くとタイトルを使います)。最初は `status: draft` で、まだ誰にも届きません。人が `stable` にしてマージすると、`guren context <Entity>` が、名前の挙がったエンティティごとに Lessons の見出しの下にルールを出します。

- `--entity` で `entities:` を、`--paths` でエンティティを持たない教訓が対象にする glob を埋め、`--from <commit|pr>` で出どころを記録します(`source:`。種類は `--kind` で `review-finding`、`escaped-defect`、`revert`、`stall`、`waiver`、`declined-finding` から選びます)。
- チェックで捕まえられるようになったら、`--enforced-by <file>#<name>` でそのチェックを書きます(手で `enforcedBy:` を足してもかまいません)。
- `--from <commit>` に不具合を取り除いたコミットを渡すと、そのコミットと親でテストを実行して `reproduced` を記録します。`[<name>]` を題に含むテストが親で失敗し、そのコミットで通れば `true`、親で通れば `false`、それ以外は `not-run` になり、理由は `reproducedBecause` に残ります(`--no-reproduce` で実行を省きます)。テストは今の環境変数のまま動きます。

`guren check --docs` は、160 文字を超えるルールと、ファイルに書かれていない `enforcedBy` を失敗にし、`review:` の日付を過ぎた教訓には警告を出します。

## 次のステップ

- [CLI リファレンス](./cli.md): ほかのコマンドの一覧
- [実装計画](./implementation-plans.md): 事実のレーンを下げる宣言のもとになる計画
- [チェックと監査の詳細](./cli-checks.md): `change:lane` が両側で実行する audit の中身
