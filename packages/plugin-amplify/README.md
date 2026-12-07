# @guren/plugin-amplify

Deploy a [Guren](https://guren.dev/) application to [AWS Amplify](https://aws.amazon.com/amplify/) hosting. The plugin bundles the app's server for Amplify's Node.js 24 runtime, stages `public/` and the Vite assets for the CDN, and writes the `.amplify/` artifact Amplify deploys.

```bash
bunx guren plugin @guren/plugin-amplify
bun add @guren/plugin-amplify
```

Installing registers `amplifyPlugin()` in `createApp()`, adds `.amplify` to `.gitignore`, and scaffolds `src/amplify.ts`. It prints the `amplify.jsonc` settings and the environment variables to set; it never writes `amplify.jsonc` itself.

## Build and deploy

Point Amplify at the build in `amplify.jsonc`:

```jsonc
{
  "deploy": {
    "build": "bunx guren amplify:build",
    "output_directory": ".amplify"
  }
}
```

Then build locally and upload, or run `aws amplifygen3 deploy` without `--prebuilt` to have Amplify build from your source:

```bash
bunx guren amplify:build
aws amplifygen3 deploy --prebuilt -e production
```

Set `APP_KEY` (as a secret), `APP_URL`, `DATABASE_URL` and `TRUST_PROXY_HOPS=4` per environment, and deploy again after changing one.

## API

- **`serveAmplify(app, options?)`** from `@guren/plugin-amplify/server`: boots the app once and serves it with `@hono/node-server` on the `HOST` and `PORT` Amplify assigns. Each request reaches Guren with an `https:` URL, a response without its own `Cache-Control` gets `private, no-store`, and `SIGTERM` drains the server and calls `app.stop()` when the app has one, within the grace period Amplify allows.

  ```ts
  // src/amplify.ts
  import app from './app.js'
  import { serveAmplify } from '@guren/plugin-amplify/server'

  await serveAmplify(app)
  ```

- **`buildAmplifyOutput(options?)`** from `@guren/plugin-amplify/build`: what `amplify:build` runs. It runs the app's `build` script when there is one, bundles the server with its SSR chunks and migrations, stages the static files, and validates the deployment manifest.
- **`amplifyPlugin()`**: the service provider factory, registered by `guren plugin`.

## Notes

- **HTTP only.** Amplify refuses WebSocket upgrades, so `webSocketMiddleware()` and live props do not run there. Run queue workers and schedules on Lambda with `@guren/plugin-lambda`.
- **PostgreSQL or MySQL.** The SQLite driver needs Bun, so the build refuses an app on SQLite.
- **Shared state.** Amplify runs more than one instance: use a database, Redis or cookie session driver, a shared OAuth state store, and `RedisRateLimitStore` for rate limits.
- **The client's IP** is the fourth `X-Forwarded-For` entry from the end on the default domain; check it on a custom domain before relying on it. Set `TRUST_PROXY_HOPS=4` for the login throttle, and pass `trustProxy: { hops: 4 }` to `createRateLimitMiddleware()`.
- **25 s to the first byte.** Longer work goes to a queue or to a response that starts streaming early.

See the [AWS Amplify deployment guide](https://guren.dev/docs/guides/amplify) for the full setup.

## License

MIT
