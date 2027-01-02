---
paths:
  - "packages/cli/src/agent-harness.ts"
  - "packages/cli/templates/agent/**"
  - "packages/cli/src/agent-targets.ts"
  - "packages/cli/tests/agent-harness.test.ts"
  - "packages/cli/tests/agent-targets.test.ts"
  - "packages/cli/tests/agent-hook-*.test.ts"
---

# The harness shipped to apps

## Commands

- `bunx guren agent:init`: Install AI agent harness (CLAUDE.md, .claude/ rules, skills, hooks, .mcp.json)
- `bunx guren agent:sync`: Refresh framework-managed harness files to the latest version (lists replaced files, skips up-to-date ones)
- `bunx guren agent:sync --dry-run`: Report what a sync would write, replace, or prune without changing any file
- `bunx guren agent:sync --prune`: Also delete managed-directory files that left the harness (reported-only by default)

## Files

- `packages/cli/src/agent-harness.ts`: AI agent: harness installer (`agent:init` / `agent:sync`)
- `packages/cli/templates/agent/`: AI agent: harness template (CLAUDE.md, .claude/ rules, skills, hooks)
