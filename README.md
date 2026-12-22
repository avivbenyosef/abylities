# abylities

<img src=".claude-plugin/icon.png?v=2" alt="A robot hand and a human hand reach for the same spark" width="160">

A Claude Code skills library, distributed as a plugin marketplace.

## Install

```sh
claude plugin marketplace add avivbenyosef/abylities
claude plugin install abylities@abylities
```

Skills are namespaced: `/abylities:<skill>`. Bare `/<skill>` also works unless another skill claims it.

## Skills

- `settings` (`/abylities:settings`): Interactively configure user or project settings using selection prompts.
- `ship` (`/abylities:ship`): After your ship instruction, commits split by layer, pushes with the right gh account, and opens a PR to the repo's integration branch with a Jira key, a body in your voice, and a label that says how much thinking the review needs: `T0` (auto-merge ok), `T1` (skim it), `T2` (validate it) or `T3` (read it carefully). When your branch sits on another open PR, the new PR stacks on it (a native GitHub stack when the `gh stack` extension is installed). Merge a stack from the bottom up, and delete each merged branch (`gh pr merge --delete-branch`), so GitHub moves the next PR down. Never merges.
- `slice` (`/abylities:slice`): Plans before code. Turns a request into the smallest design and an ordered list of PRs under the size limit, or cuts a big diff into such a list. Asks one question. Never writes code while planning.
- `session` (`/abylities:session`): Holds one work session: a goal and a stop time set before work, one-line parking of side quests, a 5-line "where are we" card, "next slice" to build a plan one slice at a time, and a wrap-up with a bookmark for next time. After the wrap-up, `ship` waits until 06:00 or the next `start`.

### The build loop

1. `slice` writes a plan with a **Progress** list: one `- [ ]` line per slice.
2. "next slice" (`session`) marks the next slice `[~]`, builds it on its own branch, and stops at "say ship it".
3. `ship` opens the PR and marks the slice `[x]` with the real minutes it took. Its report names the next slice.
4. You say "merge it", then "next slice" again. "where are we" shows `slice 2/5`.

`slice` compares the real minutes with its estimates. After 5 shipped slices, it scales new estimates to your real speed. Past the session's stop time, "next slice" offers the wrap-up instead.

### Permissions for `ship`

`ship` runs `git add`, `git commit`, `git push`, `gh label create` and `gh pr create` after your ship instruction. To skip a permission prompt at each step, allow them in your Claude Code settings, for example `Bash(git add:*)`, `Bash(git commit:*)`, `Bash(git push:*)`, `Bash(gh label create:*)` and `Bash(gh pr create:*)`. Push and PR commands start with a `GH_TOKEN=...` prefix, so a prefix rule may not match them and you may still get a prompt for those.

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
claude plugin eval . --case 'ship-*' --scaffold --allow-tools Bash   # cases with a fixture repo
node --test skills/*/scripts/    # script unit tests
```

## Add a skill

1. `cp -R template skills/<name>` and fill in `SKILL.md`
2. Bump `version` in `.claude-plugin/plugin.json`
3. Run `claude plugin validate . --strict`

Layout follows [anthropics/skills](https://github.com/anthropics/skills). Docs: [marketplace reference](https://code.claude.com/docs/en/plugins/marketplace-reference.md), [skills](https://code.claude.com/docs/en/skills.md), [plugin evals](https://code.claude.com/docs/en/plugin-evals.md).
