# @guren/plugin-amplify

## 0.1.0

### Minor Changes

- d1a6774: Add `@guren/plugin-amplify`: deploy a Guren app to AWS Amplify hosting on Node.js 24. `guren amplify:build` bundles the server, stages the static files and writes the `.amplify/` artifact, and `serveAmplify()` serves the app behind Amplify's launcher (RFC 0045). New apps list the package in `bunfig.toml`'s release-age exclusions, so its first releases install without waiting out the gate.
