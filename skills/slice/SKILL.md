---
name: slice
description: Plans before code. Turns a request into the simplest design and an ordered list of small PRs, or cuts an existing big diff into ordered PRs under the size limit. Use when the user types /slice or says "plan this", "design X", "how should we build X", "hold on before you build", "is this over-engineered", "too big", "split this into PRs", "big feature", or when ship reports too-big. Plans only; never writes code while planning.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/config.ts" read slice*), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/slice/scripts/diff-layers.ts" *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/slice/scripts/plan.ts" calibrate*), Bash(git log *), Bash(git diff *), Bash(git status *)
---

# Slice

The user wants a plan, not code. You make the design smaller, then cut the work into slices. A slice is one small PR that can merge alone. Stopping after any slice must be safe.

Script paths below use `${CLAUDE_PLUGIN_ROOT}`. If it is not substituted (outside Claude Code), use the plugin root: the folder that holds `abylities.schema.json`.

## Settings

Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/config.ts" read slice`. Keep these values (defaults in brackets):

| Setting | Default | What it does |
|---|---:|---|
| `prSizeCapLines` | 200 | The most changed lines in one slice. Lockfiles, snapshots and generated files do not count. |
| `minLines` | 15 | A slice smaller than this joins the slice next to it, when the sum stays at or under `prSizeCapLines`. |
| `maxSlices` | 8 | More slices than this: the feature is big and gets its own feature branch (see "Big feature"). |
| `maxNewFiles` | 3 | Complexity budget: new source files. |
| `maxNewAbstractions` | 1 | Complexity budget: new abstractions. |
| `maxNewDependencies` | 0 | Complexity budget: new dependencies. |
| `stateDir` | `~/.local/state/abylities` | Plan files go to `<stateDir>/plans/`. |

## Complexity budget

The complexity budget is the most new things that one plan may add. It stops a small request from growing into a big design. Count three things in your design:

1. **New files** (`maxNewFiles`, default 3): new source files. Tests, docs and migrations do not count. A change to an existing file does not count.
2. **New abstractions** (`maxNewAbstractions`, default 1): code whose only job is to let other code plug in or be swapped. Examples: an interface, a base class, a registry, a plugin point, a factory, a generic wrapper. A plain function or a plain type is not an abstraction.
3. **New dependencies** (`maxNewDependencies`, default 0): a package added to `package.json`, `go.mod`, `requirements.txt` or similar, or a new service such as Redis, Kafka or a queue.

Write the count in the plan as `used / limit` for each one, for example `New files 2 / 3`.

Add a **Smaller option** in two cases: a count is over its limit, or the request names a big shape ("plugin system", "framework", "engine", "platform"). The smaller option is a design inside all three limits, and what it gives up. Keep your design in the plan too. The budget never blocks a plan; it only makes the smaller choice visible.

When there is a smaller option, the choice between the two designs is your one question. Recommend one, and write the slices for the one you recommend.

Example: the request is "add a plugin system for integrations". A plugin system adds a registry and a plugin interface: 2 abstractions, over the limit of 1. The smaller option keeps the current `switch` and adds one `case` for each new integration: 0 abstractions. It gives up: a new integration needs a code change in one place.

To change a limit, run `/abylities:settings`, or set it in `~/.config/abylities.json` (all projects) or `.abylities.json` (one repo):

```json
{ "slice": { "maxNewFiles": 5 } }
```

## Big feature

A feature that needs more than `maxSlices` slices is a big feature. It gets its own **feature branch**. The slice PRs merge into the feature branch, not into the integration branch. Nothing reaches the integration branch until the whole feature is done, so users never see half of it.

The **integration branch** is the branch that PRs normally target, for example `develop`. Get it from `node "${CLAUDE_PLUGIN_ROOT}/skills/slice/scripts/diff-layers.ts" --base-only` (the `integration` field). Write `<integration>` below as that name, without `origin/`.

```
<integration>          → feature/<slug>          the feature branch starts from the integration branch
feature/<slug>--<a>    → feature/<slug>          one slice PR at a time, each under the size limit
feature/<slug>         → <integration>           one final PR, after every slice is merged
develop                → main                    the repo's normal release, when the repo has develop
```

The branch names carry the link, so every clone and every agent sees the same thing:

- The feature branch is `feature/<slug>`. Put the Jira key in the slug if the request has one, for example `feature/CYVD-12-teams`.
- Each slice branch is `feature/<slug>--<slice-slug>`, for example `feature/CYVD-12-teams--model`. `/ship` sends its PR to `feature/<slug>`, and creates `feature/<slug>` on origin from `<integration>` if it is not there yet.

Under **Feature branch** in the plan, write the branch name and these steps as statements. You do not run them while planning:

1. Start each slice from the latest feature branch: `git fetch origin && git switch --no-track -c feature/<slug>--<slice-slug> origin/feature/<slug>`. For slice 1, before the feature branch exists, start from `origin/<integration>`.
2. Build the slice ("next slice"), then `/ship`. Start the next slice after this one merges.
3. After the last slice merges: `git switch --no-track -c feature/<slug> origin/feature/<slug>` (or `git switch feature/<slug> && git pull origin feature/<slug>`), then `/ship final`. It opens one PR from the feature branch to `<integration>`. That PR is over the size limit on purpose: each slice was already reviewed.
4. If the final PR is behind `<integration>` or has conflicts, use **Update branch** on the PR page in GitHub, or resolve the conflicts there.

Each slice must still be green alone, at or under `prSizeCapLines`, and in layer order. Keep a big feature short-lived: days, not weeks, so the final PR merges cleanly. The one question is approval of the plan and the branch name, unless a bigger decision is open.

## Pick the mode

- **Cut mode**: the work already exists as a diff, and the user says "too big" or "split this into PRs", or ship reported `too-big`.
- **Plan mode**: everything else. The code is not written yet.

## Plan mode

Read the code that the request touches before you design. Do not write, edit or create code files. Do not run commands that change the repo.

1. **Ask.** Restate the request in one sentence, in the user's words where possible.
2. **Reuse.** Find what already exists: functions, patterns, tables, packages. Name each one with its path. A new pattern needs a stated reason.
3. **Smallest design.** Write the design that does the ask and nothing more:
   - No abstraction until a second caller exists. No interface with one implementation. No config for a value that never changes. No wrapper that only forwards.
   - No new infrastructure dependency when the current stack covers the need.
   - Write down each thing you left out and why, under "Dropped".
   - New ideas that are not part of the ask go under "Parked". Do not design them.
4. **Budget.** Count the design against the complexity budget (section above). Write a **Smaller option** when that section says so.
5. **Slices.** Cut the design into slices:
   - One concern for each slice. One title line must cover it.
   - Each slice is at or under `prSizeCapLines` and at or over `minLines`.
   - Each slice is green alone: it builds and its tests pass without the slices after it.
   - Order: prep refactors first, then model, repository, service, handler or API, UI, docs and config. A test goes with the code it tests.
   - More than `maxSlices`: it is a big feature. Plan a feature branch (see "Big feature"), name each slice branch, and list every slice.
6. **Estimate** in agent minutes for each slice and in total: the time an AI agent needs to write, test and ship the slice. Not in human hours or days.
   - Run `node "${CLAUDE_PLUGIN_ROOT}/skills/slice/scripts/plan.ts" calibrate --state-dir <stateDir>`. It compares past estimates with the real minutes that ship recorded.
   - `calibrated` is `true`: write your own guess as `est` in **Progress**, and your guess times `ratio` (rounded) as **Agent min** in **Slices**. After the total, write `calibrated ×<ratio> from <pairs> slices`.
   - `calibrated` is `false`: both are your own guess. After the total, write `uncalibrated (<pairs> of 5 slices measured)`.
7. **One question.** End with exactly one question: the decision that changes the plan most, with your recommendation first. If nothing is open, ask for approval of the plan.

## Cut mode

Do not commit, stash, reset, switch branches or create branches. v1 only plans the cut; you make no change in git.

1. Run `node "${CLAUDE_PLUGIN_ROOT}/skills/slice/scripts/diff-layers.ts"` in the repo. Add `--base <branch>` when the user names the base. It prints JSON and changes nothing.
2. `problems` not empty: report each problem in one line with its fix, and stop.
3. Use the `base` from the script. Do not guess another base from branch names. Say which base you used when `baseSource` is `remote-guess`, `local-guess` or `current-branch`, as a statement (for example "Base: develop, guessed from local branches"), not as a request. An `on-base` warning means you are on the base branch, so only the work that is not on the base yet is cut.
4. Start from `slices`. They are in layer order, and each is at or under the cap except a slice with `overCap`. Improve them by hand:
   - Move a file to the slice of its concern when its layer is wrong (`other` often hides a layer).
   - A slice that mixes two concerns becomes two slices.
   - A slice with `overCap` is one file over the cap. Split it by concern or by hunk, and say how.
   - Keep the layer order. Keep each slice green alone.
5. `too-many-slices` warning: it is a big feature. Plan a feature branch (see "Big feature"). Use the `base` from step 3, without `origin/`, as `<integration>`. The work is already written, so slice 1 cannot start from a clean branch: say that each slice branch takes only that slice's files, and that the agent who builds the slices moves them (v1 does not move files).
6. For each slice, write the files, the lines, a title line, and what it depends on. Write the title in the repo's commit style: the script output has `logStyle` (conventional, sentence or unknown) and `recentSubjects` (the last 10 commit subjects on the base).
7. End with exactly one question: approval of the cut, or the one decision that changes it.

## Plan file

Write the plan to `<stateDir>/plans/<repo-name>/<YYYY-MM-DD>-<short-slug>.md` (expand `~`). Then print the plan. If the write fails, print the plan and say where it should go.

Plan mode uses every section; **Feature branch** only for a big feature. Cut mode uses only the title, **Ask**, **Base**, **Slices**, **Progress**, **Question**, and **Feature branch** for a big feature.

```markdown
# <title>

**Ask:** <one sentence>
**Base:** <cut mode only: the base branch and baseSource>

## Reuse
- <thing> (`<path>`): <how>

## Design
<3 to 8 lines>

## Dropped
- <what was left out>: <why>

## Budget
New files <n> / <maxNewFiles>, new abstractions <n> / <maxNewAbstractions>, new dependencies <n> / <maxNewDependencies>.
Blast radius: <n> existing files and <layers> that the design changes.

## Smaller option
<only when a count is over its limit or the request names a big shape: the design, and what it gives up>

## Slices
| # | Title | Files | Est. lines | Tier guess | Depends on | Agent min |
|---|-------|-------|-----------:|------------|------------|----------:|

Total: <n> slices, about <n> agent minutes, <calibrated ×<ratio> from <pairs> slices | uncalibrated (<pairs> of 5 slices measured)>.

## Progress
- [ ] 1. <title> · est <your own guess in agent minutes>

## Feature branch
<big feature only: the feature branch name, the slice branch names, and the 4 steps from "Big feature">

## Parked
- <idea that is not part of the ask>

## Question
<exactly one, with the recommendation first>
```

Tier guess: T0 docs, tests or config; T1 small and local; T2 normal feature; T3 auth, security, payments, database schema or migrations, critical data flow.

**Progress** has one line for each slice, in the same order and with the same title as **Slices**. Write each line exactly as `- [ ] <n>. <title> · est <minutes>`, with no `·` inside the title. Scripts read these lines: session's "next slice" marks a line `[~]` when the slice starts, and ship marks it `[x]` with the real minutes and the PR number. Do not change a line after that.

After the user approves the plan, "next slice" (the session skill) builds the slices one at a time.

## The one question

Every plan ends with exactly one question. It is one sentence with one question mark, under "Question", with your recommendation first. Write every other open point as a statement in the plan, not as a request: no second question, no "or do you want...", no "tell me if...".

## Never

These apply while you plan. After the user approves the plan, the agent that builds a slice follows the plan's steps.

- Write, edit or create code while planning. The plan file is the only file you write.
- Ask more than one question, in any form.
- Commit, stash, reset, switch or create branches, push, or change git config.
- Add a slice for an idea in "Parked".
- Estimate in human hours or days.
