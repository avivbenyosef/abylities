# abylities — repo conventions

This repo is both a marketplace (`.claude-plugin/marketplace.json`) and its single plugin (`.claude-plugin/plugin.json`, `"source": "./"`). Every folder under `skills/` ships automatically. `template/` is not loaded as a skill.

To split into several plugins later, move each into `plugins/<name>/` with its own `plugin.json`. Do not use `strict: false` + `skills` arrays at the root: `claude plugin eval` and `--plugin-dir` can't resolve a plugin without `plugin.json`.

- Every skill should get an eval case in `evals/<case>/` (`prompt.md` + `graders/*.md`) that checks it fires.
- One skill = one folder `skills/<kebab-name>/` with `SKILL.md` (frontmatter `name` + `description`). Optional `scripts/`, `references/`, `assets/`.
- `name` must equal the folder name. `description` says what it does AND when to trigger (slash command + phrases). Keep SKILL.md under 500 lines.
- Plugin and marketplace names: kebab-case, never prefixed `claude-`, `anthropic-`, `cc-plugin-`.
- After changes: `claude plugin validate . --strict` must pass. Bump `version` in `plugin.json` when skills change: installed users stay pinned until it changes.
- This file lives in `.claude/` on purpose: a root `CLAUDE.md` would ship inside the plugin and trigger a validation warning.
