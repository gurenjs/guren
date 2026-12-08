// Runs inside the out-of-workspace fixture, never from scripts/: Bun resolves bare
// specifiers from the importing file, and from here they must land on the fixture's dist.
// Bundles one app the way `lambda:build` does (packages/plugin-lambda/src/build.ts):
// same minify options, defines, external and stub set for an app with no SQL client.
// Usage: bun --no-install bundle-app.ts <entry> <outdir>; prints one JSON line.
import {
  BUN_DEPLOY_MINIFY,
  DEV_ONLY_MODULES,
  SQL_CLIENT_MODULES,
  renderDevOnlyStub,
} from '@guren/core/internal/deploy-build'

const [entry, outdir] = process.argv.slice(2)
if (!entry || !outdir) throw new Error('usage: bundle-app.ts <entry> <outdir>')

const stubs: Record<string, string> = {}
for (const module of [...DEV_ONLY_MODULES, ...SQL_CLIENT_MODULES]) {
  stubs[module.specifier] = renderDevOnlyStub(module, `${module.specifier} is stubbed`)
}
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const filter = new RegExp(`^(?:${Object.keys(stubs).map(escape).join('|')})$`)

const result = await Bun.build({
  entrypoints: [entry],
  throw: false,
  outdir,
  target: 'node',
  minify: BUN_DEPLOY_MINIFY,
  metafile: true,
  define: {
    'process.env.NODE_ENV': '"production"',
    'import.meta.url': '"file:///var/task/config/lambda.js"',
  },
  external: ['@aws-sdk/*'],
  plugins: [{
    name: 'perf-baseline-stubs',
    setup(build) {
      build.onResolve({ filter }, (args) => ({ path: args.path, namespace: 'perf-baseline-stub' }))
      build.onLoad({ filter: /.*/, namespace: 'perf-baseline-stub' }, (args) => ({ contents: stubs[args.path], loader: 'js' }))
    },
  }],
})
if (!result.success) {
  for (const log of result.logs) console.error(String(log))
  process.exit(1)
}

const outputs = result.outputs.filter((output) => output.kind === 'entry-point')
if (outputs.length !== 1) throw new Error(`expected one entry output, got ${outputs.length}`)
const metafile = result.metafile as { inputs: Record<string, unknown> } | undefined
if (!metafile) throw new Error('Bun.build returned no metafile')

console.log(JSON.stringify({
  file: outputs[0]!.path,
  inputs: Object.keys(metafile.inputs),
}))
