# AWS Amplify にデプロイする

AWS Amplify は、Web アプリを CDN の後ろでホストし、サーバーを Node.js 24 で動かします。`@guren/plugin-amplify` は、Guren のアプリを Amplify がデプロイする形に組み立てるプラグインです。`guren amplify:build` がサーバーを Node 24 向けにバンドルし、`public/` と Vite のアセットを CDN 用にそろえて、デプロイ用のマニフェストと一緒に `.amplify/` へ書き出します。

Amplify はデプロイごとに HTTP サーバーを 1 つ動かし、アクセスが増えるとインスタンスを増やします。そのため、状態やクライアントの識別をプロセスに頼っていた箇所で、アプリの設定が変わります。

| アプリの中 | Amplify での置き場所 | 説明 |
|---|---|---|
| データベース | コンピュートから届く PostgreSQL か MySQL | [Amplify で動くもの](#amplify-で動くもの) |
| `APP_KEY`、`APP_URL` などの設定 | 環境ごとの環境変数 | [環境変数](#環境変数) |
| セッション、OAuth state、レート制限 | 共有のストア | [インスタンス間で共有する状態](#インスタンス間で共有する状態) |
| クライアントの IP アドレス | `X-Forwarded-For` の末尾から 4 番目 | [クライアントの IP とレート制限](#クライアントの-ip-とレート制限) |
| `public/` と Vite のアセット | CDN | [静的アセット](#静的アセット) |

## Amplify で動くもの

アプリの HTTP ルートはすべて動きます。SSR の有無にかかわらず Inertia のページが表示でき、API ルート、Server-Sent Events、ストリーミングのレスポンスも使えます。API-only のブループリントも同じ手順でデプロイします。

次の機能は、Amplify のホスティングにない仕組みを必要とします。

- **WebSocket**: Amplify は接続のアップグレードを受け付けないので、`broadcast.webSocketMiddleware()` と [Live props](./live-props.md) は動きません。サーバーのファイルがソケットのルートを登録していると、`guren doctor` が警告します。更新は [Server-Sent Events](./broadcasting.md#server-sent-events-sse) かポーリングで送ってください。
- **キューのワーカーとスケジュール**: ホスティングのプロセスはリクエストに答えるだけです。ジョブは SQS に送り、ワーカーとスケジューラーは[サーバーレスガイド](./serverless.md)のとおり Lambda で動かします。1 つのアプリで両方のプラグインを使えます。
- **SQLite**: SQLite のドライバーは Bun を必要としますが、Amplify は Node で動くので、`amplify:build` は SQLite のアプリをビルドしません。先に PostgreSQL か MySQL へ移してください。
- **Amplify のマネージド PostgreSQL とサインイン**: Guren からはまだ接続できません。`DATABASE_URL` には別の場所で動かしているデータベース（プライベートなものは Amplify の VPC コネクタ経由）を指定し、認証はアプリ自身のものを使い続けます。

## インストール

```bash
bunx guren plugin @guren/plugin-amplify
```

このコマンドを実行すると、パッケージがインストールされ、`createApp()` に `amplifyPlugin()` が登録され、`.gitignore` に `.amplify` が加わり、`src/amplify.ts` が生成されて、`amplify:build` コマンドが使えるようになります。生成されるエントリは、アプリを 1 回だけ起動して、Amplify が割り当てたポートで配信します。

```ts
import app from './app.js'
import { serveAmplify } from '@guren/plugin-amplify/server'

await serveAmplify(app)
```

インストールの最後に、`amplify.jsonc` の設定、環境変数 `APP_URL`、`APP_KEY`、`TRUST_PROXY_HOPS`、デプロイのコマンドが表示されます。`amplify.jsonc` は作成も変更もしません。このファイルには AWS アカウント内で重複しないアプリ名が必要で、バックエンドの設定がすでに入っていることもあるからです。

## `amplify.jsonc` を設定する

Amplify にまだアプリがなければ、`aws amplifygen3 create` でアプリを作ります。このとき書き出される `amplify.jsonc` には Bun の既定値（`bun run build` と `dist`）が入っているので、Amplify が Guren のビルドを実行してその出力をアップロードするように、2 つの値を置き換えます。

```jsonc
{
  "deploy": {
    "build": "bunx guren amplify:build",
    "output_directory": ".amplify"
  }
}
```

Amplify 側でビルドするときは、`aws amplifygen3 app get` が表示するアプリの設定ではなく、ソースにある `amplify.jsonc` の値が使われます。

## 環境変数

環境変数は、環境ごとに `aws amplifygen3 var set` で設定します。`--secret` を付けると値を標準入力から読むので、シェルの履歴に残りません。

```bash
bunx guren key:generate | aws amplifygen3 var set APP_KEY --secret -e production
printf '%s' "$DATABASE_URL" | aws amplifygen3 var set DATABASE_URL --secret -e production
aws amplifygen3 var set APP_URL https://my-app.amplify.app -e production
aws amplifygen3 var set TRUST_PROXY_HOPS 4 -e production
```

`my-app` はアプリの名前に置き換えてください。

- `APP_KEY` はセッションの Cookie に署名する鍵で、Cookie のセッションドライバーではセッションそのものの暗号化にも使います。環境ごとに 1 つの鍵を使い続けてください。鍵を入れ替えるときは古い鍵を `APP_PREVIOUS_KEYS` に残します。そのまま差し替えると、全員がログアウトします。
- `APP_URL` には、その環境の正規の HTTPS の URL を設定します。本番でこれがないとアプリは起動に失敗しますが、Amplify はデプロイを成功と報告したうえで、すべてのリクエストに 502 を返します。
- `TRUST_PROXY_HOPS` は、ログインのスロットルにクライアントのアドレスの位置を伝えます（[クライアントの IP とレート制限](#クライアントの-ip-とレート制限)）。

変更した環境変数がアプリに届くのは次のデプロイからなので、`var set` のあとはもう一度デプロイします。

本番の URL は、アプリの名前を入れた `https://<app>.amplify.app` だと前もって分かります。それ以外の環境の URL にはランダムな部分が入り（`https://<env>-<random>--<app>.amplify.app`）、最初のデプロイが終わるまで分かりません。一度デプロイして URL を確かめ、`APP_URL` を設定してから、もう一度デプロイしてください。

`GUREN_TESTING` は、プレビューを含めてどの環境にも設定しないでください。設定すると、リクエストがサインインするユーザーを自分で選べるようになります。

## ビルドとデプロイ

手元でビルドして、成果物をアップロードします。

```bash
bunx guren amplify:build
aws amplifygen3 deploy --prebuilt -e production
```

`--prebuilt` にパスを渡さなければ、`deploy.output_directory` のディレクトリがアップロードされます。`--prebuilt` を付けずに `aws amplifygen3 deploy` を実行するとソースがアップロードされ、Amplify 側で `deploy.build` が実行されます。

`amplify:build` は、アプリに `build` スクリプトがあればそれを実行してから、SSR のチャンクとマイグレーションを含めてサーバーをバンドルし、静的ファイルをそろえて、マニフェストを検証します。成果物をそろえる前に `guren doctor` と同じデプロイ先ランタイムのチェックを実行し、インメモリのストア、Bun でしか読めないパスワードハッシャー、ファイルシステムを走査するプロバイダ探索が見つかると警告を出します（ビルドは止めません）。未適用のマイグレーションは、手元と同じくサーバーの起動時に適用されます。

バンドルには、`config/database.ts` が作るデータベースのクライアントだけが入り、ほかは除かれます。入れるクライアントを自分で選ぶときは、次のように指定します。

```bash
bunx guren amplify:build --database postgres,mysql
```

## インスタンス間で共有する状態

同じユーザーのリクエストでも別のインスタンスに届くことがあるので、リクエストをまたいで残す必要があるものは、プロセスのメモリに置けません。

- **セッション**: `bunx guren add session` を実行します。生成される `config/session.ts` は、`SESSION_DRIVER` が未設定なら `database` のストアを使います。Redis や Cookie のドライバーでもかまいません。
- **OAuth state**: [Cloudflare のガイド](./cloudflare.md#セッションと-oauth-state-はデータベースに保存する)にあるとおり、`config/oauth.ts` で `DatabaseOAuthStateStore` を渡します。
- **レート制限**: 既定のストアはプロセスごとに数えます。`app/Http/Middleware/AuthThrottle.ts` の `authThrottle()` の中にある `createRateLimitMiddleware()` の呼び出しと、アプリで宣言しているすべてのリミッターに、`@guren/core/redis` の `store: new RedisRateLimitStore(redis)` を足してください。

インメモリのセッションストアや OAuth state のストアは、`guren doctor` が報告します。

## クライアントの IP とレート制限

サーバーから見ると、どのリクエストも Amplify のプロキシから届きます。環境に届くどのホスト名（`amplify.app` の URL、カスタムドメイン、デプロイごとの URL）でも、クライアントのアドレスは `X-Forwarded-For` の末尾から 4 番目にあります。後ろの 3 つは Amplify のプロキシで、クライアントが自分で送った値はその前に付くので、クライアントがこの位置をずらすことはできません。

`guren add auth` が生成するログインのスロットルは `TRUST_PROXY_HOPS` を読みます。上のとおり Amplify では `4` を設定してください。設定しないと、スロットルにはクライアントのアドレスが見えず、同じメールアドレスへの試行をまとめて数えるので、数回の失敗でそのメールアドレスが全員に対してロックされます。

アプリで宣言しているリミッターにも、同じ設定を渡します。

```ts
createRateLimitMiddleware({ limit: 60, trustProxy: { hops: 4 }, store: new RedisRateLimitStore(redis) })
```

スロットルが `TRUST_PROXY_HOPS` を読むようになる前に生成したアプリでは、`app/Http/Middleware/AuthThrottle.ts` に独自の `clientIp()` があります。`@guren/core` から `resolveClientIp` を import し、`resolveClientIp(ctx, { hops: 4 })` を返すように書き換えてください。

Amplify では `GUREN_ALLOW_UNVERIFIED_PEER` を設定しないでください。接続元のアドレスが分からないとき、開発用のエンドポイントはすべての呼び出しを断ります。Amplify ではそれが正しい動きです。

## ホストと HTTPS

`config/http.ts` の本番のホスト認可は `APP_URL` のホスト名だけを受け付け、それ以外の `Host` には 403 を返します（`/health` は対象外です）。Amplify の環境は、ほかのホスト名でも応答します。

- 追加したカスタムドメイン
- デプロイごとの URL（`https://<deployment-id>--<app>.amplify.app`、`aws amplifygen3 deployment get` で確認できます）。デプロイのたびに変わります

CDN はクライアントが送った `X-Forwarded-Host` を実際に届いたホスト名に置き換えるので、一覧にないホスト名には 403 が返ります。デプロイごとの URL は一覧に加えず、アプリで受け付けるカスタムドメインを `config/http.ts` の本番の分岐に加えてください。

```ts
    : env.APP_URL
      ? { allowedHosts: [`${new URL(env.APP_URL).hostname}:*`, 'www.example.com:*'], exclude }
      : false,
```

`*.amplify.app` のようなワイルドカードは使わないでください。ほかの Amplify アプリまですべて受け付けてしまいます。OAuth のプロバイダには、環境ごとにリダイレクト URI を 1 つずつ登録します。

平文の HTTP は、アプリに届く前に CDN が HTTPS へリダイレクトします。プラグインは各リクエストを `https:` の URL で Guren に渡し、本番のアプリは `Strict-Transport-Security` を最初から送るので、`createForceHttpsMiddleware()` は要りません。

## キャッシュ

CDN がサーバーのレスポンスをキャッシュするのは、`Cache-Control` が共有キャッシュを許しているときだけです。また、Cookie はキャッシュのキーに含まれません。そこで `serveAmplify()` は、`Cache-Control` を付けていないレスポンスに、リダイレクトも含めて `Cache-Control: private, no-store` を付けます。

エッジでキャッシュさせたいレスポンスには、`s-maxage` を含む `Cache-Control` を自分で付けます。このヘッダーを付けたレスポンスは、どの訪問者にも同じ内容を返すものとして扱われます。Inertia の部分リロードや、Bearer トークンへの JSON レスポンスは Cookie を設定しないことがあり、その場合は同じ URL を次に開いた訪問者にそのまま返されてしまいます。

## 静的アセット

`public/` と Vite のビルドは、アプリより手前で CDN が配信します。Vite のハッシュ付きチャンクには `Cache-Control: public, max-age=31536000, immutable` が付き、存在しないチャンクはこのヘッダーなしの 404 になります。ブラウザがドキュメントとして描画する形式（`.html`、`.htm`、`.svg`、`.xhtml`、`.xml`）には、フレームワークが自分で `public/` を配信するときと同じく `Content-Disposition: attachment` と `X-Content-Type-Options: nosniff` が付きます。

`GET` と `HEAD` では、同じパスの静的ファイルがアプリのルートより優先されます。静的ディレクトリと同じ名前の下にアプリがルートを登録している場合、一致するファイルがなければリクエストはアプリに届きます。ただし `/public/assets/` の下では、ファイルがなければ 404 になります。

## 制限

Basic プランの ap-northeast-1 で測った値です。

| 制限 | 値 |
|---|---|
| 最初のバイトを返すまでの時間 | 25 秒。超えると CDN が 504 を返します。それより前にストリーミングを始めたレスポンスは、もっと長く続けられます |
| リクエストボディ | 約 6 MB を超えると 400 で断られます |
| レスポンスボディ | 少なくとも 20 MB は、バッファしてもストリーミングでも返せました |
| コンピュートのパッケージ | 512 MB（AWS のクォータ） |
| メモリ | 2,048 MB（AWS のクォータ） |

25 秒を超える処理はキューに送るか、早めにストリーミングを始めるレスポンスにしてください。

## `tar` の脆弱性の報告

ビルドが使う `@aws-amplifygen3/adapter-nodejs` 1.0.0 はまだ `tar` 7 を取り込むので、`guren audit` はその脆弱性を high として報告します。パッケージャーが `tar` を読み込むのは、ビルドが実行しないコマンドの中だけです。報告を消すには、`package.json` で上書きしてから `bun install` を実行します。

```json
{
  "overrides": {
    "tar": "^8.0.5"
  }
}
```

## 次のステップ

- どのデプロイ先にも当てはまる確認は、[デプロイガイド](./deployment.md)にあります。
- 公開したあとは、[本番運用ランブック](./operations.md)に沿って運用します。
