import { definePlugin, type ServiceProviderConstructor } from '@guren/core'

/** Reserved so a later field never forces another registration-shape change. */
export interface AmplifyPluginConfig {}

const factory = definePlugin<AmplifyPluginConfig>({
  name: 'amplify',
  register() {},
})

/**
 * Register the Amplify plugin. Imports nothing from the build side, so a compute
 * bundle that lists it never pulls in the AWS packager (RFC 0045 §1).
 *
 * @example createApp({ providers: [amplifyPlugin()] })
 */
export function amplifyPlugin(config: AmplifyPluginConfig = {}): ServiceProviderConstructor {
  return factory(config)
}
