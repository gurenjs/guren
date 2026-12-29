# フロントエンドガイド

Guren では、Inertia.js と React を組み合わせてシングルページアプリのような操作感を作ります。コントローラーが Inertia レスポンスを返し、フロントエンドが `resources/js/pages/` の下にある React コンポーネントを描画する、という分担です。サーバーが Inertia プロトコルのどこまでを実装しているかは [Inertia プロトコル対応](./inertia.md)を参照してください。

## プロジェクト構成
- `resources/js/app.tsx`: Inertia アプリのブートストラップと、グローバルなプロバイダーの登録
- `resources/js/ssr.tsx`: SSR を有効にしたときにバックエンドが使うサーバーレンダラーをエクスポートする
- `resources/js/pages/`: コントローラーの応答に対応する React コンポーネント
- `resources/js/components/`: 共有 UI コンポーネントの置き場所（推奨）
- `resources/css/app.css`: Tailwind などの CSS のエントリーポイント

## ページコンポーネント
ページのファイル名は、`.guren/pages.gen.ts` に自動生成される page definitions と対応しています。各ページは props を `interface Props` として宣言し、codegen がそれをページの定義に写します。

```ts
// Controller
return this.inertia(pages.posts.Index, {
  data,
  pagination,
})
```

```tsx
// resources/js/pages/posts/Index.tsx
import type { PaginatedPageProps } from '@guren/core'
import { Head, Link } from '@inertiajs/react'
import type { PostResourceData } from '@/app/Http/Resources/PostResource'

interface Props extends PaginatedPageProps<PostResourceData> {}

export default function Index({ data, pagination }: Props) {
  return (
    <>
      <Head title="Posts" />
      <div className="space-y-4">
        {data.map((post) => (
          <article key={post.id} className="rounded-g-card border border-g-line bg-g-panel p-4">
            <h2 className="text-lg font-semibold">{post.title}</h2>
            <p className="text-g-text-2">{post.excerpt}</p>
            <Link className="text-g-accent-text underline" href={`/posts/${post.id}`}>
              Read more
            </Link>
          </article>
        ))}
      </div>
      <p className="mt-4 text-sm text-g-text-2">{pagination.meta.total} posts</p>
    </>
  )
}
```

コントローラーが渡す props が `Props` と食い違うと、`this.inertia(pages.posts.Index, …)` がコンパイルエラーになります（[型安全](#型安全)を参照）。子コンポーネントなど別の場所で同じ型を使いたいときは、`@guren/inertia-client/contracts` の `PageProps<typeof pages.posts.Index>` でページの定義から読み出します。

## レイアウトと共有 UI
ナビゲーションなどの共通 UI をページ間で使い回すには、ページをレイアウトコンポーネントで包みます。

```tsx
// resources/js/components/Layout.tsx
export function Layout({ children }: React.PropsWithChildren) {
  return (
    <div className="min-h-screen bg-g-page text-g-text">
      <header className="border-b border-g-line bg-g-panel">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-6 py-4">
          <a href="/">Guren</a>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-6 py-10">{children}</main>
    </div>
  )
}
```

```tsx
// resources/js/pages/posts/Index.tsx
import { Layout } from '@/resources/js/components/Layout'

export default function Index({ posts }: Props) {
  return (
    <Layout>
      {/* page content */}
    </Layout>
  )
}
```

### UI コンポーネント

`bunx guren add ui` は、トークンでスタイルを付けた少数のコンポーネント(`Button`、`Label`、`Input`、`Textarea`、`Select`、`Checkbox`、`Field`、`Card`、`LinkCard`、`Alert`、`Pagination`)を `resources/js/components/ui/` にコピーします。`make:feature` と `make:auth` が書き出すページも、これらを import します。ファイルはアプリのものなので、`Input.tsx` のフォーカスリングや `Button.tsx` の余白を変えれば、import しているすべてのページに反映されます。

```tsx
import { Button } from '@/resources/js/components/ui/Button'
import { Input } from '@/resources/js/components/ui/Input'
import { Label } from '@/resources/js/components/ui/Label'

<Label htmlFor={emailId}>Email</Label>
<Input id={emailId} type="email" className="mt-1" aria-invalid={form.errors.email ? true : undefined} />
<Button type="submit" block disabled={form.processing}>Sign in</Button>
```

`Field` は、フォームの 1 つのキーを配線します。`guren codegen` は、body スキーマが object の名前付き POST・PUT・PATCH・DELETE ルートごとに、フォームの contract を `.guren/forms.gen.ts` に書き出します。`Field` はこの contract を読み、ラベル、バリデータが宣言した `required` や長さと範囲の制限を付けた入力欄、その下のサーバーのエラーを描画します。`make:feature` が書き出す New と Edit のページもこれを使います。

```tsx
import { useRouteForm } from '@guren/inertia-client/forms'
import { postsStoreForm } from '@/.guren/forms.gen'
import { Button } from '@/resources/js/components/ui/Button'
import { Field } from '@/resources/js/components/ui/Field'

const form = useRouteForm(postsStoreForm, { title: '', body: '' })

<form method="post" action={postsStoreForm.path} onSubmit={form.handleSubmit}>
  <Field form={form} name="title" />
  <Field form={form} name="body" as="textarea" />
  <Button type="submit" disabled={form.processing}>Create</Button>
</form>
```

`method="post"` と `action` は、ページのハイドレーションが終わる前の送信に備えるものです。その間に送信するとブラウザは素の POST を送り、CSRF トークンが無いのでサーバーは受け付けません。このときブラウザには、再読み込みして送り直すよう案内する 419 の「Page Expired」ページが表示されます。それでも、パスワードを含むフィールドの値が GET の URL に載ることはありません。HTML のフォームは GET と POST しか送れないため、PUT や PATCH のフォームでも `post` と書きます。パスにパラメータがあるときは、`@guren/inertia-client/forms` の `resolveRouteUrl(postsUpdateForm.path, { id: post.id })` で action を組み立てます。

ラベルは、アプリに[翻訳](./i18n.md#フォームのラベル)があればその翻訳、無ければフィールド名を単語に分けたものになります(`startsAt` なら「Starts at」)。変えるときは `label` を、スキーマから決まらない入力欄(`textarea`、`password`、`file`)には `as` を渡します。`Field` と `useRouteForm` を使うには、`/forms` を export している `@guren/inertia-client` が必要です。

`Alert` は、何が起きたかを利用者に伝えるお知らせです。`title` に結果、子要素に補足、`action` に次の操作を渡します。`LinkCard` は、押すと何かが開くカードです。タイトルがカードでただ一つのリンクになり、カード全体を覆います。編集など別の操作は `actions` に渡します。

```tsx
import { Alert } from '@/resources/js/components/ui/Alert'
import { LinkCard } from '@/resources/js/components/ui/LinkCard'

<Alert tone="danger" title="保存できませんでした">接続を確認して、もう一度試してください。</Alert>
<LinkCard href={`/posts/${post.id}`} title={post.title} meta={post.status} actions={<Link href={`/posts/${post.id}/edit`}>編集</Link>}>
  {post.excerpt}
</LinkCard>
```

再実行、`--diff`、`--force` については [`add ui`](./cli.md#add-ui) を参照してください。

Dev Center の [Components ページ](./application-diagnostics.md#コンポーネント)では、コピーを variant と状態ごとに描画し、テンプレートと違うコピーがどれかも確認できます。

## フォームとナビゲーション
- `<Link href="/posts/new">Create Post</Link>` で遷移すると、ページ全体は再読み込みされません。
- フォームの状態の管理と送信には、上の `useRouteForm()` か、Inertia の `useForm()` を使います。

バリデーションエラーをコントローラーから返す必要はありません。検証に失敗するとフレームワークがフォームへリダイレクトし、フォームは `form.errors` でエラーを読みます（[バリデーション](./validation.md#inertia-リクエストの自動ハンドリング)を参照）。

## Partial Reloads
いま表示しているページを読み込み直すときに、props をすべて取り直す必要はありません。クライアントが visit オプションの `only` か `except` で必要な props を指定すると、サーバーはその props だけを返します。

```tsx
import { router } from '@inertiajs/react'

router.reload({ only: ['users'] })
router.visit('/users?active=true', { except: ['companies'] })
```

リクエストには、現在のコンポーネント名が `X-Inertia-Partial-Component` ヘッダーで付きます。そのため、props は応答が同じコンポーネントを描画する場合にだけ絞り込まれます。ログインページへのリダイレクトのように別のページに行き着いた visit では、props がすべて返ります。共有 props も同じように絞り込まれますが、`errors` はどの応答にも含まれます。

関数として渡した prop は、実際に送るときになって初めて評価されます。partial reload で対象から外れた prop は、そのクエリも実行されません。

```typescript
import { Controller } from '@guren/core'
import { pages } from '@/.guren/pages.gen'

export class UserController extends Controller {
  async index() {
    return this.inertia(pages.users.Index, {
      users: () => User.all(),
      companies: () => Company.all(),
    })
  }
}
```

ページコンポーネント側は `users: User[]` と宣言したままでかまいません。コントローラーの呼び出しは関数を解決した後の型で検査され、`ControllerInertiaProps` からも `User[]` として読み取れます。

`always()` で包んだ prop は、`only` や `except` の指定に関係なく、すべての応答に含まれます。フレームワークも、flash に入ったバリデーションエラーをこの形で共有しています。flash から読む共有 props は、応答に載るかどうかにかかわらずそのリクエストで消費されてしまうので、同じように包んでおく必要があります。

```typescript
import { always, getSessionFromContext, shareInertiaProps } from '@guren/core'

shareInertiaProps((ctx) => ({ flash: always(getSessionFromContext(ctx)?.getFlash('status')) }), container)
```

## Deferred Props
`defer()` で包んだ prop は初回の応答には含まれず、最初の描画が終わった直後にクライアントが取りに行きます。重いクエリが終わるのを待たずにページを表示できます。

```typescript
import { Controller, defer } from '@guren/core'
import { pages } from '@/.guren/pages.gen'

export class UserController extends Controller {
  async index() {
    return this.inertia(pages.users.Index, {
      users: () => User.all(),
      permissions: defer(() => Permission.all()),
      teams: defer(() => Team.all(), 'attributes'),
      projects: defer(() => Project.all(), 'attributes'),
    })
  }
}
```

初回の page object には、後から読み込む prop のキーが `deferredProps` に入ります。キーは第 2 引数のグループ名（省略時は `default`）ごとにまとめられ、上の例では `{ "default": ["permissions"], "attributes": ["teams", "projects"] }` になります。クライアントはグループごとに partial reload を 1 回ずつ送るので、`teams` と `projects` は一緒に届き、`permissions` はそれと並行して読み込まれます。コールバックが実行されるのは、この後続のリクエストのときだけです。

クライアント側では、後続のリクエストが返るまで prop は `undefined` です。`Props` では省略可能として宣言し、`<Deferred>` の中で描画してください。値が届くまでは fallback が表示されます。

コントローラーはどの prop にも deferred な値を渡せるので、必須として宣言していても型検査は通ってしまいます。`?` を付けずに宣言した prop に `defer()` を渡していると、`guren check` が警告を出します。

```tsx
import type { PageProps } from '@guren/inertia-client/contracts'
import { Deferred } from '@inertiajs/react'
import { pages } from '@/.guren/pages.gen'

type Props = PageProps<typeof pages.users.Index>

export default function Index({ users, permissions }: Props) {
  return (
    <>
      <UserTable users={users} />
      <Deferred data="permissions" fallback={<p>Loading permissions...</p>}>
        <PermissionList permissions={permissions ?? []} />
      </Deferred>
    </>
  )
}
```

## アセットとスタイル
生成されたアプリには Tailwind CSS が設定済みです。`resources/css/app.css` を編集するか、好みの CSS フレームワークを追加してください。画像やフォントなどのアセットを足すときは `public/` の下に置きます。

色は `resources/css/guren.css` にある Guren UI のトークンから選びます。`--g-accent` や `--g-text` といった CSS 変数と、それを使う `bg-g-panel`・`text-g-text-2`・`border-g-line` などの Tailwind ユーティリティがあります。トークンはシステムのダークモードに合わせて切り替わるので、`dark:` の指定は要りません。生成された `.oxlintrc.json` は `resources/js/` で `guren/no-raw-color` を有効にしていて、`bg-white` や `text-slate-500` のようなパレットのクラス、`bg-[#db1b1b]` のような任意の色、`style` に書いた hex 値を報告します。

### vendor チャンク
`vite build` は依存パッケージを共有チャンクにまとめます。`react-vendor` には React と React DOM が入ります。中身が変わるのは React を更新したときだけなので、フレームワークを更新してもブラウザはこのチャンクをキャッシュから読み込めます。生成されたアプリでは Guren のクライアントと Inertia が `framework-vendor` に入り、それ以外のパッケージはすべて `vendor` に入ります。各ページは `vendor` を直接読み込むので、一部の機能が `import()` で読み込むライブラリも、すべての訪問者に配信されます。こうしたライブラリは、プラグインの `manualChunks` オプションで `vendor` から外せます。

```ts
// vite.config.ts
guren({
  manualChunks: (id) => (id.includes('/node_modules/zod/') ? 'zod' : undefined),
})
```

関数にはモジュールのパスが、区切りを `/` にそろえた形で渡されます。戻り値は次の 3 通りです。

- チャンク名を返すと、モジュールはそのチャンクに入ります。ダウンロードするのは、それを import するコードだけです。
- `null` を返すとチャンク名は付かず、import のされ方に応じて Vite が分割します。
- `undefined` を返すと、既定のまとめ方のままになります。

このオプションは SSR ビルドには適用されません。`build.rollupOptions.output.manualChunks` か `codeSplitting` を自分で設定した場合も使われず、その設定がすべてのチャンクを決めます。

### 圧縮済みのアセット
`vite build` は、`public/assets/` に出力した 1 KB 以上の圧縮の効くファイル（JavaScript、CSS、SVG、JSON、ソースマップ、WebAssembly）の隣に、brotli（`.br`）と gzip（`.gz`）で圧縮したコピーを書き出します。元のファイルより小さくならないコピーは書き出しません。アプリ自身がファイルを配信する構成（`bun bin/serve.ts` や Docker イメージ）では、`Accept-Encoding: br` を送るブラウザに `.br` のファイルが `Content-Encoding: br` と `Vary: Accept-Encoding` 付きで返ります。React の vendor チャンクなら、転送量はおよそ 5 分の 1 になります。`Accept-Encoding` のないリクエストと `Range` ヘッダー付きのリクエストには、これまでどおり元のファイルを返します。この探し方をするのは `public/assets/` の下だけなので、`public/` のほかの場所に自分で置いた `.gz` は、そのファイルのまま配信されます。

コピーを作る分だけビルドに時間がかかり（小さなアプリで 0.5 秒ほど）、ディスクも使います。不要なら `vite.config.ts` で止められます。

```ts
// vite.config.ts
guren({
  precompress: false,
})
```

コピーは、すべてのプラグインが書き出しを終えたあとのディスク上のファイルから作ります。ビルドは、書き出したファイルの隣にある `.br` と `.gz` のうち今回作らなかったものを削除します。`build.emptyOutDir` を切っているときに古いコピーが残らないようにするためで、`precompress: false` のときは書き出したファイルの隣のコピーをすべて削除します。

Cloudflare、Vercel、Lambda、Amplify のデプロイ用プラグインは、このコピーをアップロードしません。これらの CDN は自分でレスポンスを圧縮するためです。

### モジュールの先読み
本番の HTML には、クライアントのエントリが読み込むチャンクと、表示するページのチャンクを指す `<link rel="modulepreload">` が入ります。ブラウザは import を 1 段ずつたどらずに、これらをエントリと同時に取りに行けます。ページのチャンクは、生成される `pageManifest` と同じ `resources/js/pages/<Component>.tsx` から探します。自前の `resolve` 関数で別の場所から読み込むページには、エントリのチャンクだけを先読みします。`import()` で読み込むチャンクは先読みしません。開発サーバーでは出力しません。

## favicon とドキュメント head
本番の HTML はサーバー側で組み立てるもので、`public/index.html` は読み込まれません。そのため、このファイルに `<link>` を書いてもブラウザには届きません。サイト全体の head に入れるマークアップは `inertia` オプションで登録します。生成されたアプリでは、`src/app.ts` からプレースホルダーの `public/favicon.svg` にリンクしてあります。

```typescript
const app = createApp({
  inertia: {
    document: {
      head: '<link rel="icon" type="image/svg+xml" href="/favicon.svg" />',
    },
  },
  // ...
})
```

マークアップは手を加えずにそのまま出力されるので、開発者が書いた文字列だけを渡してください。`public/` 直下のファイルは Bun ランタイムが配信します。Node ベースのデプロイでは CDN から配信してください。

これらのファイルはデプロイしても名前が変わらないので、アプリが自分で配信するときは `Cache-Control: public, max-age=3600` を付けます。ブラウザは 1 時間たつと `/favicon.svg` や `/robots.txt` の新しい版を確かめに来ます。`/public/assets/` 以下のハッシュ付きのビルド出力は、これまでどおり 1 年間 `immutable` でキャッシュされます。別のヘッダーを送るときは、`src/main.ts` の `autoConfigureInertiaAssets()` に `rootPublicAssets: { cacheControlHeader }` を渡します。

```typescript
autoConfigureInertiaAssets(app, {
  importMeta: import.meta,
  rootPublicAssets: { cacheControlHeader: 'public, max-age=86400' },
})
```

ブラウザがドキュメントとして描画する形式のファイル (`.html`、`.htm`、`.svg`、`.xhtml`、`.xml`) には、`Content-Disposition: attachment` と `X-Content-Type-Options: nosniff` が付きます。URL を直接開いてもファイルはダウンロードされ、中のスクリプトが自サイトのオリジンで動くことはありません。

画像・スクリプト・スタイルシート・フォントは影響を受けず、`<img src="/logo.svg">`、CSS の `url()`、`<link rel="icon">` もこれまでどおり読み込まれます。Content-Disposition は、遷移するかダウンロードするかを決めるだけだからです。ただし `<iframe>` や `<object>` への埋め込みは遷移として扱われるため、この形では描画されなくなります。

ユーザーがアップロードしたファイルを一切置かない public ディレクトリなら、`rootPublicAssets: { inlineDocuments: true }` と `inlineDocuments: true` で、ルートの系統ごとにこの動作を止められます。そうでない場合は、そのページをコントローラーから返してください。

Cloudflare・Vercel・Lambda の各プラグインは、ビルド時に同じ方針を拡張子ごとにプラットフォームへ宣言します。`inlineDocuments` はこの宣言には伝わりません。宣言を書き込むファイルはデプロイ先のガイド（[デプロイ](./deployment.md)、[Cloudflare](./cloudflare.md)）に載っています。そこから消したルールは次のビルドで元に戻るので、ビルドのたびに消してください。

## サーバーサイドレンダリング
どのアプリにも既定で `resources/js/ssr.tsx` が入っていて、`@guren/inertia-client` の `renderInertiaServer()` を呼び出します。`autoConfigureInertiaAssets(app, { importMeta })` を使ってブートすると、Guren が次の処理を自動で行います。

- 開発時は、`bun run dev` と一緒に Vite dev サーバーを起動して管理します。
- `VITE_DEV_SERVER_URL` は、すでに起動している外部の Vite dev サーバーを明示的に使いたい場合にだけ設定します。
- 本番では、ビルド済みのクライアントマニフェスト (`public/assets/.vite/manifest.json`) を見つけて `GUREN_INERTIA_ENTRY`/`GUREN_INERTIA_STYLES` を設定します。
- SSR マニフェスト (`public/assets/.vite/ssr-manifest.json`) を見つけると、`GUREN_INERTIA_SSR_ENTRY` / `GUREN_INERTIA_SSR_MANIFEST` を設定し、サーバーレンダリングを有効にします。

必要なアセットは、`codegen` を含む標準のビルドで生成します。

```bash
bun run build
```

コンポーネントの解決方法を変えたい場合は、`resources/js/ssr.tsx` を編集して `renderInertiaServer()` に別の `resolve` を渡します。`autoConfigureInertiaAssets` を使わない場合は、`configureInertiaAssets` を呼ぶ前に、必要な環境変数を自分で設定してください。

## 型安全

コントローラーとページコンポーネントの間の型安全は、自動で走る codegen の仕組みによって保たれています。

### 型の流れ

```mermaid
flowchart LR
  Page["ページコンポーネント<br/>resources/js/pages/posts/Show.tsx<br/>interface Props { post }"]
  Codegen["codegen<br/>.guren/pages.gen.ts<br/>PagePropsMap / PageContract"]
  Controller["コントローラー<br/>PostController.show()<br/>this.inertia(pages.posts.Show, { post })"]

  Page -- "Props を抽出" --> Codegen
  Codegen -- "Props の型を供給" --> Controller
```

1. **ページコンポーネントで Props を定義する**。各ページが受け取るデータを `interface Props` で宣言します。

```tsx
// resources/js/pages/posts/Show.tsx
import type { PostResourceData } from '@/app/Http/Resources/PostResource'

interface Props {
  post: PostResourceData
}

export default function Show({ post }: Props) {
  return <h1>{post.title}</h1>
}
```

   この import には `type` を付けたままにしてください。Resource を値として import すると、そのクラスと、クラスが import しているものがクライアントのバンドルに入ります。新しく作ったアプリの `guren.arch.ts` では、`guren check` がこの import を失敗として報告します（[アーキテクチャ境界](./cli-checks.md#アーキテクチャ境界)を参照）。

2. **codegen が Props を抽出する**。`bun run codegen`（`bun run dev` の実行中にも自動で走ります）がすべてのページコンポーネントを読み、`interface Props` を取り出して `.guren/pages.gen.ts` に書き出します。

```ts
// .guren/pages.gen.ts（自動生成）
export interface PagePropsMap {
  'posts/Show': { post: PostResourceData }
}

export const pages = {
  posts: {
    Show: defineGeneratedPage<'posts/Show', PagePropsMap['posts/Show']>(...)
  }
}
```

3. **コントローラーが型チェックされる**。コントローラーで `this.inertia(pages.posts.Show, { ... })` を呼ぶと、TypeScript が第二引数を `PageContract` の Props 型と照らし合わせます。プロパティが足りなかったり型が合わなかったりすると、コンパイルエラーになります。

```ts
// app/Http/Controllers/PostController.ts
import { pages } from '@/.guren/pages.gen'

export default class PostController extends Controller {
  async show() {
    const post = await Post.findOrFail(id)
    // ✅ 型チェック済み: { post } は Show.tsx の Props と一致する必要がある
    return this.inertia(pages.posts.Show, { post: new PostResource(post).toJSON() })
  }
}
```

### Props でのローカル型の使用

Props からは、同じファイルに定義した型も参照できます。こうした型も codegen が自動で集めます。

```tsx
type Author = { id: number; name: string }

interface Props {
  post: { title: string; author: Author }
}
```

`Author` と `Props` の両方が `pages.gen.ts` に抽出されます。

### Props でのインポート型の使用

Resource ファイルなど、別のモジュールからインポートした型も追跡されます。

```tsx
import type { PostResourceData } from '@/app/Http/Resources/PostResource'

interface Props {
  post: PostResourceData
}
```

codegen がインポートパスを書き換えるので、`pages.gen.ts` からも同じ型を参照できます。

### Tips

- バックエンドとフロントエンドで型を共有するには、モデルから Drizzle の推論型を再エクスポートします（例: `export type PostRecord = typeof posts.$inferSelect`）。
- 長い相対パスの代わりに、プロジェクトルートを指す `@/` エイリアスを使います。サーバー側では tsconfig の `paths` が、フロントエンドのビルドでは Guren の Vite プラグインがこれを解決します。
- Props を追加・変更したら、`bun run codegen` を実行して `pages.gen.ts` を更新してください。

## ホットリロード
`bun run dev` を実行すると Bun が Vite dev サーバーを自動で起動するので、TSX を変更するとすぐにリロードされます。

Vite はポート 5173 で待ち受け、そのポートが使用中なら空いている次のポートに移ります。バナーの **Asset server** の行も、ページが読み込むアセットの URL も、HMR の接続も、Vite が実際にバインドしたポートを使います。2 つのアプリを並べて動かすときなど、別のポートで起動したい場合は `GUREN_VITE_PORT` を設定します。

```bash
GUREN_VITE_PORT=5180 bun run dev
```

`GUREN_VITE_PORT` で変わるのは、Guren が起動する Vite のポートだけです。自分で起動した Vite dev サーバーを使うときは、その URL を `VITE_DEV_SERVER_URL` に設定します。この場合、Guren は Vite を起動しません。

バックエンドもリロードされます。`dev:server` は `NODE_ENV=development bun --hot bin/serve.ts` を実行するので、コントローラー・ルート・モデルへの変更は、再起動しなくても次のリクエストから反映されます。ルートを追加したときは codegen が走ってもう一度リロードが入り、そこで落ち着きます。

ただし、プロセスの中に持っている状態はリロードで引き継がれません。メモリドライバーのセッションとキャッシュは空の状態から作り直され、モジュールレベルの変数も初期化されます。Redis やデータベースなどプロセスの外にあるストアは影響を受けないので、セッションをプロセスの外に置いていればサインインしたままです。

この既定の設定が入る前に作ったプロジェクトでは、`dev:server` を次のように書き換えてください。`NODE_ENV=development` を付けておくと、起動時のシードが引き続き実行されます（[データベースガイド](./database.md)を参照）。

```json
"dev:server": "NODE_ENV=development bun --hot bin/serve.ts"
```

その場合は `@guren/cli` も最新版にしてください。古いバージョンは codegen のたびに `.guren/` を書き直すので、サーバーのリロードが止まらなくなります。

開発の流れを細かく調整したい場合は、`@guren/core/runtime` の `startViteDevServer()` を使って Vite を自分で制御できます。
