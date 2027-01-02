---
paths:
  - "packages/cli/src/bin.ts"
  - "packages/cli/src/command-output.ts"
  - "packages/cli/src/discovery.ts"
  - "packages/cli/src/changed-files.ts"
  - "packages/cli/src/process-exit.ts"
  - "packages/cli/src/define-command.ts"
  - "packages/cli/src/run-cli.ts"
  - "packages/cli/src/gate.ts"
  - "packages/cli/tests/bin-*.test.ts"
  - "packages/cli/tests/discovery*.test.ts"
  - "packages/cli/tests/changed-files.test.ts"
---

# CLI process, command output, discovery

## Files

- `packages/cli/src/bin.ts`: CLI entry point, and the one place a finished command ends the process: a routes file or `db/schema.ts` a command imported may hold a timer or client open that nothing in the CLI closes, so every command built with `define-command.ts` exits once `run()` settles, through `process-exit.ts`, which waits for each stdout/stderr write first (Bun's `process.exit()` drops what is still queued on a pipe). `keepsProcessAlive()` exempts the commands that hand the process to a listener or REPL (`dev`, `tool:dev`, `console`); a plugin's command that succeeds is never ended here, since its lifetime is unknown (a failing one exits with its code, as before). A command does not end its own `run()` with `process.exit(0)`
- `packages/cli/src/command-output.ts`: What `gate` and `plan:verify` share when spawning an app's scripts: `readScripts`, `resolveScriptCommand` (script, else fallback), and the findings shaping. The two classify a missing script and a failure differently (`fail` with a doctor hint in the gate, `blocked` in verify), so only the mechanics live here
- `packages/cli/src/discovery.ts`: AI agent: shared file discovery utilities (module-aware — scans `modules/*/` too). `collectProjectFiles()`, the whole-project walk (`check --arch`, the spec module view, plugin calls, `discoverTestFiles()`, `deps:exposure`), skips `NON_SOURCE_DIR_NAMES` and the root's `public/assets` (`BUILD_OUTPUT_DIR`, the Vite plugin's default client `outDir`; a custom `outDir` is not read), whose minified bundles would otherwise be parsed as source; `isBuildOutputPath()` is the same rule for a relative path, which `change/red-runs.ts` mirrors `discoverTestFiles()` by
- `packages/cli/src/changed-files.ts`: Git-diff-based file filtering shared by `check --changed`
