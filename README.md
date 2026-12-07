# abylities

Aviv's Claude Code skills library, distributed as a plugin marketplace.

## Install

```sh
claude plugin marketplace add ~/Projects/abylities   # or <owner>/abylities once on GitHub
claude plugin install abylities@abylities
```

Skills are namespaced: `/abylities:<skill>`. Bare `/<skill>` also works unless another skill claims it.

## Skills

- `settings` (`/abylities:settings`): Interactively configure user or project settings using selection prompts.

## Settings

Run `/abylities:settings` (or edit the JSON files directly). Skills read configuration from:

1. `~/.config/abylities.json` — user defaults
2. `.abylities.json` (repo root) — project overrides (takes precedence)

Top-level keys are general settings shared across skills; an object keyed by `<skill-name>` holds skill-specific settings (and overrides any matching top-level key). Missing files or keys fall back to each skill's defaults. Keep secrets in environment variables rather than `.abylities.json`.

```json
{
  "setting1": "value",
  "example-skill": {
    "setting2": "value"
  }
}
```

Settings are defined in `abylities.schema.json` and read/validated with `node scripts/config.ts`:

```sh
node scripts/config.ts read [skill-name]
node scripts/config.ts validate
```

## Develop

```sh
claude --plugin-dir .            # load this repo for one session; /reload-plugins after edits
claude plugin validate . --strict
claude plugin eval . --runs 1    # runs evals/<case>/ — costs model calls
```

## Add a skill

1. `cp -R template skills/<name>` and fill in `SKILL.md`
2. Bump `version` in `.claude-plugin/plugin.json`
3. Run `claude plugin validate . --strict`

Layout follows [anthropics/skills](https://github.com/anthropics/skills). Docs: [marketplace reference](https://code.claude.com/docs/en/plugins/marketplace-reference.md), [skills](https://code.claude.com/docs/en/skills.md), [plugin evals](https://code.claude.com/docs/en/plugin-evals.md).
