# Common Pitfalls

Lessons learned from code review cycles that no single file path can trigger. The rest is in `.claude/rules/pitfalls/`, loaded with the files each one is about.

## Core-First Architecture

- **Never reference `@guren/server` in docs or user-facing code.** Use `@guren/core` for all imports. The `audit:core-first` script catches this.
- **When adding exports to `@guren/server`**, they are auto-available from `@guren/core` (via `export *`). No need to touch core's index.
- **When adding ORM exports**, they must be explicitly listed in `packages/core/src/index.ts` (allowlist, not `export *`).
- **Don't reference non-existent symbols in docs.** Verify imports compile before documenting them.

## Stale Build Artifacts

- **A stale `dist/` can fail tests silently, not just loudly.** The documented symptom is a DTS build error (`could not find declaration file`), but a stale artifact can also load fine and merely *lack a field added since it was built* — which surfaces as a confusing `toEqual` mismatch in an unrelated package's unit test.
- **`packages/cli` tests reach `@guren/server` through `dist/`, not `src/`.** `@guren/core` resolves to `packages/core/src/index.ts`, but its `export * from '@guren/server'` follows the workspace symlink to `packages/server`'s `exports`, which points at `dist/index.js`. So anything a CLI test loads via `@guren/core` (routers, route definitions) is the *built* server, however fresh the source is.
- **`git stash` does not make a checkout clean.** `dist/` is untracked, so stashing leaves stale artifacts in place. When a test fails only on one machine, rebuild before bisecting: `bun run build:clean` (or `bun run build:<pkg>` for a targeted check).

## Duplicate Work

- **A branch is not safe just because it started clean.** Six PRs (#409, #445, #598, #604, #622, #714) reimplemented work that reached `main` while they were open — twice from a session this one had itself spawned. The `git push` PreToolUse hook (`scripts/git/push-overlap-hook.ts`, wired in `.claude/settings.json`) blocks a push whose branch touches files `main` has rewritten since the merge base, and names the commits that touched them. It judges the directory the push runs in (the payload `cwd`, then `cd <dir> &&` and `git -C <dir>` in the command) and the refs the command names, not the hook process's cwd and HEAD: those describe the session's worktree, and a push from a sibling worktree was blocked on the session branch's files (the same defect class as #349). It runs before the user approves the command, so it never runs git in that directory, whose config could name a program: every call passes `--git-dir` for the project's own repository (from `CLAUDE_PROJECT_DIR`), a worktree is matched by real path against `git worktree list`, and a directory outside the project and its worktrees is skipped.
- **The hook runs its own `git fetch`, and must.** Trusting the `origin/main` already on disk is the whole failure: a ref nobody refreshed reports "0 commits behind" and the check passes an overlap it cannot see. Measured on #714 — the naive form found 0 files, the fetching form found 10. A fetch that fails is reported and blocks, rather than falling through to a clean verdict.
- **Do not name paths that exist only on your branch in a `spawn_task` prompt.** #717's follow-up prompt told a fresh session to edit `packages/cli/src/add-cache.ts`, a file that lived only in the unmerged #714; the session necessarily rebuilt it, duplicating that PR. Name the PR number and say whether the follow-up should wait for it or stack on it.
