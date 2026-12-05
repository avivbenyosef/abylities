# abylities

Aviv's Claude Code skills library, distributed as a plugin marketplace.

## Install

```sh
claude plugin marketplace add ~/Projects/abylities   # or <owner>/abylities once on GitHub
claude plugin install abylities@abylities
```

Skills are namespaced: `/abylities:<skill>`. Bare `/<skill>` also works unless another skill claims it.

## Skills

None yet. See "Add a skill" below.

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
