import { createApp } from '@guren/core'
import { createLambdaHandler } from '@guren/core/lambda'
import { createRedisClient } from '@guren/core/redis'

// lazyConnect: the bundle measurement never runs this module, but it must stay safe to run.
const redis = await createRedisClient({ url: 'redis://127.0.0.1:1', lazyConnect: true, enableOfflineQueue: false })
const app = createApp({ routes: (router) => { router.get('/', (c) => c.text('ok')) } })
await app.boot()

export const handler = createLambdaHandler(app)
export const redisStatus = redis.status
