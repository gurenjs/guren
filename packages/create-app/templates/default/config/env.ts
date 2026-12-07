import { defineEnv, Env, type InferEnv } from '@guren/core'

const env = defineEnv({
  APP_NAME: Env.string().default('Guren'),
  APP_KEY: Env.string().secret().requiredInProduction()
    .describe('Root secret for signing and encryption; each use derives its own key.'),
  APP_URL: Env.url().requiredInProduction()
    .describe('Public base URL. Production host authorization answers only to its hostname.'),
  PORT: Env.port().default(3333),
  TRUST_PROXY_HOPS: Env.number().optional()
    .describe('Proxies that append to X-Forwarded-For; the login throttle keys on the client they report.'),
  HOST: Env.string().default('0.0.0.0'),
  // config/database.ts carries the fallbacks, which differ per driver.
  DATABASE_URL: Env.string().optional(),
  TEST_DATABASE_URL: Env.string().optional()
    .describe('Read under NODE_ENV=test by the SQLite driver only.'),
})

export default env

declare module '@guren/core' {
  interface AppEnv extends InferEnv<typeof env> {}
}
