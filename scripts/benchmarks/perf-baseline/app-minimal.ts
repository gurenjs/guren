import { createApp } from '@guren/core'
import { createLambdaHandler } from '@guren/core/lambda'

const app = createApp({ routes: (router) => { router.get('/', (c) => c.text('ok')) } })
await app.boot()

export const handler = createLambdaHandler(app)
