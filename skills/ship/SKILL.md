---
name: ship
description: Ships the current work in one sequence after the user's ship instruction - commits split by layer, push, a PR to the repo's integration branch with the right gh account, a Jira key, a PR body in the user's voice, proof, and a 3-line report. Also writes only the commit and PR text on request. Use when the user types /ship or says "ship it", "open PR", "just open PR", "commit and push", "ship final", "write the PR description", "write the commit message". Never commits before the ship instruction. Never merges.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/ship/scripts/preflight.ts" *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/ship/scripts/voice-lint.ts" *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/slice/scripts/plan.ts" *)
---

# Ship

The user gives one ship instruction. You run the full sequence with no more questions: checks, Jira, lint, commits, push, PR, report. The checks can stop the sequence. Nothing else pauses it.

Script paths below use `${CLAUDE_PLUGIN_ROOT}`. If it is not substituted (outside Claude Code), use the plugin root: the folder that holds `abylities.schema.json`.

## The ship instruction

The current message must ask to ship: `/ship`, "ship it", "open PR", "just open PR", "commit and push". An instruction from an earlier change does not count. If the message only asks to look at, review or explain a diff, do not commit. Do the requested task and stop.

One instruction approves commit, push, PR and the Jira link for this change. It never approves a merge.

"Write the PR description" or "write the commit message" is text mode. See the last section.

## Voice file

The voice file is `voiceFile` from preflight when it is set. Otherwise it is `references/voice.md` in this skill. Read it before you write any commit subject or PR text.

## Steps

### 1. Preflight

Run `node "${CLAUDE_PLUGIN_ROOT}/skills/ship/scripts/preflight.ts"` in the repo. It prints JSON and changes nothing.

Before the first run:

- The user names a base ("ship to hotfix"): run preflight with `--base <branch>`.
- The user names a PR to stack on ("ship on top of #12", "stack it on #12"): get its branch with `gh pr view 12 --json headRefName --jq .headRefName` (no `ghEnv` yet: this is a read), then run preflight with `--base <that branch>`.

Then:

- `problems` not empty: stop. Report each problem in one line with its fix. These problems have a way forward:
  - `no-merge-base`: run the fetch command in its message, then run preflight again.
  - `too-big`: suggest `/slice` to cut the change into PRs under the limit. Continue only if the user says "ship anyway". Put "over the size limit" in the report.
  - `cutoff`: continue only if the user types "override". Put "after cutoff" in the report.
  - `feature-branch-missing`: this is a slice branch (`feature/<slug>--<slice>`) of a big feature, and `feature/<slug>` is not on origin yet. Run the fetch, push and fetch commands in its message (the ship instruction covers them), then run preflight again. The push creates the feature branch from the integration branch on origin; it pushes no local commits.
  - `on-feature-branch`: you are on the feature branch itself, and the work must go on a slice branch. Run `git switch -c <featureBranch>--<short-slug>` (the changes come along), then run preflight again.
- `onBase` is true: create a branch first with `git switch -c <type>/<short-slug>`. Put the Jira key in the slug if there is one. This keeps the working tree as it is.
- `stackParent` is set: the PR stacks on the open PR `#<stackParent.number>`, because the branch sits on it or the user named it. Preflight finds a parent by itself from the fetched branches. Warnings for a stack:
  - `stack-parent-moved`: the parent has commits this branch does not have. Say so in the report; the PR may conflict with it.
  - `stack-ambiguous`: the branch sits on two open PRs that do not stack, so the PR goes to `integrationBase`. Say so in the report.
  - `no-auto-retarget`: the repo keeps merged branches, so the parent must merge with `--delete-branch` (see "Report").
- Keep `base`, `featureBranch`, `ghEnv`, `jira`, `jiraKey`, `jiraProject`, `voiceFile`, `bannedWords`, `logStyle`, `recentSubjects`, `uiFiles`, `tier`, `tierLabel`, `tierReasons`, `labels`, `integrationBase`, `stackParent`, `ghStack` and `slice` for the next steps.
- `slice` is set: this branch builds slice `<slice.n>` of the plan `<slice.plan>`, started with "next slice". Step 6.8 ticks it.

`ghEnv` is a shell prefix, for example `GH_TOKEN="$(gh auth token --user work-account)"`. Write it in front of a `git` or `gh` command in one Bash call, so the token applies to that command only. A `ssh-remote` warning means that `git push` uses the SSH key and not `ghEnv`.

### Tier

Preflight guesses how much thinking a review of the change needs, from its paths and size. `tierReasons` says which files set it.

| Tier | Label | Color | Means |
|---|---|---|---|
| T0 | `T0` | `0E8A16` | Docs, tests, images or codegen output only. Safe to merge without reading. |
| T1 | `T1` | `8FD694` | Small and local. Skim the diff. |
| T2 | `T2` | `FBCA04` | A normal change. Check that it works. The code itself needs no line-by-line read. |
| T3 | `T3` | `B60205` | Auth, secrets, payments, data, infra or a critical path. Read the code carefully. |

Read the diff before step 6. Raise the tier when the diff shows a risk that the paths do not, for example a change to who can see data, to money math, or a delete of data. Write the reason. Never lower the tier. The label shows risk only: it never merges anything.

### 2. Jira

Skip this step when `jira` is `off`. Preflight sets `jira` to `off` in repos whose last 20 commits have no Jira key, so personal repos get no tickets.

- `jiraKey` exists: use it.
- No key and `jira` is `create`: create a ticket with the Atlassian tools in `jiraProject`, the project that the repo's recent commits use. Write the summary for a product person: casual, non-technical, one or two sentences. Use the new key from here on.
- No key, and the Atlassian tools are not available or `jira` is `link`: continue without a key. Say so in the report.

### 3. Lint and fast checks

1. Find the repo's own checks: `package.json` scripts (`lint`, `typecheck`, `test`), `Makefile`, `golangci` config.
2. Run the lint fix command if one exists. Note every file it changed.
3. Run lint, typecheck and the tests for the changed area. Record each command and its result for the PR body.
4. A failure that the change caused: fix it, then run the check again. A failure that exists on `base` too: record it under "Not verified" and continue.

### 4. Commits

1. Stage only the files of this change. Name each path. Never use `git add -A` or `git add .`.
2. If a file looks like a secret (`.env`, `*.pem`, `*credentials*.json`, `*service-account*.json`, a token in the diff), stop and tell the user.
3. Split by layer, in this order: schema or model, repository, service, handler or API, UI, docs and config. A test goes with the code it tests. One concern for each commit.
4. Write each subject in the repo's style (`logStyle`, `recentSubjects`) and from the voice file. When the repo uses Jira keys, end each subject with `(<jiraKey>)`.
5. Check each subject: `node "${CLAUDE_PLUGIN_ROOT}/skills/ship/scripts/voice-lint.ts" --kind commit --title "<subject>" --style <logStyle>`, plus `--jira <key>` when there is a key and `--ban <words>` when `bannedWords` is not empty (comma-separated).

### 5. Push

Run `<ghEnv> git push -u origin HEAD` in one Bash call. If the push fails, stop and report the error. Do not retry with another account or another credential. Never change the global gh account. Never force push.

### 6. PR

1. Write the title and body from the voice file. End the title with `(<jiraKey>)` when there is a key.
2. UI change (`uiFiles` not empty) and `proof` is `auto`: run the app and take screenshots with the agent-browser skill. Put them under `### Demo`. If you cannot run it, write that under "Not verified".
3. Write the body to a temporary file. Run `node "${CLAUDE_PLUGIN_ROOT}/skills/ship/scripts/voice-lint.ts" --kind pr --title "<title>" --body-file <file> --style <logStyle>`, plus `--jira <key>` when there is a key and `--ban <words>` when `bannedWords` is not empty (comma-separated). Fix every error. Run it again. Stop after 2 rounds and report what is left.
4. Start the Risk section with the tier label in bold and its reason, for example `**T2**: 120 lines in the users handler.` When `stackParent` is set, add `Merge after #<stackParent.number>.` to the Risk section.
5. `labels` is true: run `<ghEnv> gh label create "<label>" --color <color> --description "<means>" --force` with the label of the final tier from the table. `--force` makes it safe to run again.
6. Run `<ghEnv> gh pr create --base <base> --head <branch> --title "<title>" --body-file <file> --label "<label>"`. Leave out `--label` when `labels` is false or the label could not be created, and say so in the report.
7. `stackParent` is set and `ghStack` is true: make it a native GitHub stack with `<ghEnv> gh stack link --base <stackParent.bottomBase> <each number in stackParent.chain> <the new PR number>`. Use PR numbers, not branch names, so the command pushes nothing. When `ghStack` is false or the link fails, the PR is a plain chain of PRs: say so in the report.
8. `slice` is set: run `node "${CLAUDE_PLUGIN_ROOT}/skills/slice/scripts/plan.ts" tick --plan "<slice.plan>" --slice <slice.n> --pr <the new PR number>`. It marks the slice `[x]` and records the real minutes since it started. Keep `slice.actual` and `progress` from its output for the report. When it fails, say so in the report with the command to run by hand. Until the slice is ticked, "next slice" on this branch resumes it.

### 7. Report

Three lines, nothing else, in the same goofy, warm register as the voice file (for example "yo, PR's up", "yalla", "<3"):

1. The PR URL.
2. The tier label and the risk, in a few words, plus any override ("over the size limit", "after cutoff") and the stack ("stacked on #12", "plain chain"). For example: `T1: one handler, tests pass, stacked on #12`.
3. One next action for the user. With a `no-auto-retarget` warning, it is: review and merge #<stackParent.number> first, with `gh pr merge --delete-branch`. After a tick, it is the loop: `slice <n>/<total> in <actual> min (est <est>). next: slice <progress.next.n> (<progress.next.title>), say next slice`. When `progress.finished` is true: `last slice. merge it and the goal is done`.

## Final PR of a big feature

"/ship final", "ship the feature" or "open the final PR" on a feature branch (`feature/<slug>`): run preflight with `--final`. It stops when a slice PR into the feature branch is still open (`feature-not-done`), when the branch has local commits or tracked changes that are not on origin (`final-unreviewed`, `final-dirty`), or when it cannot check (`final-unchecked`, `final-not-pushed`). Report each one and stop. The `feature-merge` warning replaces `too-big`. Skip steps 3 and 4 (lint and commits) and step 5 (push): the branch is already on origin. In the PR body, add `### Slices` after "How to review", with each merged slice PR: `<ghEnv> gh pr list --base <featureBranch> --state merged --limit 100 --json number,title`.

## Never

- Commit before the ship instruction, or for a later change on an old instruction.
- Merge, use `--admin`, skip hooks with `--no-verify`, or force push.
- Revert, stash, reset or check out the user's working-tree changes.
- Switch the global gh account. Use `ghEnv` for each command.
- Claim a check that did not run.

## Text mode

For "write the PR description" or "write the commit message": run preflight for `logStyle`, `jiraKey` and `tier`. Its problems do not stop text mode. Write the text from the voice file, with the tier label at the start of the Risk section (see step 6), and run voice-lint on it. Print the text. Add no label. Do not commit, push or open a PR.
