---
paths:
  - "packages/cli/src/mcp-skills.ts"
  - "packages/cli/src/mcp-skills-check.ts"
  - "packages/cli/src/make-mcp-skill.ts"
  - "packages/cli/tests/*mcp-skill*.test.ts"
---

# MCP skills (RFC 0042)

## Commands

- `bunx guren make:mcp-skill refunds --description "Process a refund per shop policy"`: A skill for the MCP endpoint (RFC 0042 §1): `resources/skills/<name>/SKILL.md` (`--module` for `modules/<m>/resources/skills/`), which `guren codegen` publishes into `.guren/mcp-skills.gen.ts`; both frontmatter values quoted (a bare `no` or `123` is a valid name YAML reads as another type); refuses a name outside the Agent Skills rule and prints the `skills` option when the app's `mcpPlugin()` calls, read whole and with no file skipped, carry none

## Files

- `packages/cli/src/mcp-skills.ts`: The one reading of the skills an app publishes on its MCP endpoint (RFC 0042 §1.1, §1.2), and the module codegen renders from it: `discoverMcpSkills()` (a directory under `resources/skills/`, root or module, holding a regular `SKILL.md` at its top; every regular file below it; no dotfile, and no symlink followed, the skills directory's own included; a directory with no manifest is never descended into), `nestedSkillManifests()` (a `SKILL.md` below another skill's directory, the rule `@guren/plugin-mcp` refuses a module by at boot, restated because the CLI cannot import the plugin), `readMcpSkills()` (UTF-8 files as text, any other as base64, a path two skills give published once, with warnings for that, for nesting and for a manifest in another case) and `generateMcpSkills()`, which writes `.guren/mcp-skills.gen.ts` for an app that has a skill, already holds the file, or names the module in a file `pluginCallFiles()` lists (read only when the app depends on the plugin), and writes it empty rather than removing it, so the `import()` in `mcpPlugin({ skills })` resolves on a fresh checkout. Digests, sizes and frontmatter are the SDK's to compute at boot, never the CLI's. `tests/mcp-skills.test.ts` loads the generated module through `@guren/plugin-mcp`'s `loadSkills()`
- `packages/cli/src/mcp-skills-check.ts`: `guren check`'s MCP skills group (RFC 0042 §1.6) and `loadMcpSkillCatalog()`, the one place the CLI asks which skills the endpoint would serve: it hands the contents `readMcpSkills()` publishes to `SkillsExtension.load()` of the SDK the CLI depends on (imported on demand, limits lifted), so `mcp-skill-frontmatter:*` and `tool:list`'s skills are the endpoint's own verdict and the CLI parses no frontmatter. Layout findings come from `McpSkillsContent.problems`, sizes from its `sizes`, `mcp-skills-stale` from `planMcpSkillsModule()` (the rule codegen writes by), and `mcp-skills-unserved` from `scanPluginCalls()`. Only `mcp-skill-host-limit` and an unverified serving verdict are advisory
