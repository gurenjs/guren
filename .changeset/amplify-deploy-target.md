---
'@guren/cli': minor
---

AWS Amplify is a deploy target (RFC 0045 §4, §5). `guren plugin @guren/plugin-amplify` registers `amplifyPlugin()`, ignores `.amplify`, scaffolds `src/amplify.ts` and prints the `amplify.jsonc` build settings and the per-environment variables, never writing `amplify.jsonc` itself. An app declaring the plugin gets the three deploy-runtime verdicts in `guren doctor`, `guren check` and the build, judged for Node.js 24, and a fourth, `deploy-websocket-unsupported`, which warns when a server source mounts `webSocketMiddleware()`, since Amplify refuses WebSocket upgrades. The auth scaffold's login throttle reads the client address through `resolveClientIp()`, with `trustProxy: { hops }` from an optional `TRUST_PROXY_HOPS`, so an app behind a proxy or CDN no longer keys every login on one shared address.
