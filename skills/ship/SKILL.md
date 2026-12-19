---
name: ship
description: Ships the current work in one sequence after the user's ship instruction - commits split by layer, push, a PR to the repo's integration branch with the right gh account, a Jira key, a PR body in the user's voice, proof, and a 3-line report. Also writes only the commit and PR text on request. Use when the user types /ship or says "ship it", "open PR", "just open PR", "commit and push", "ship final", "write the PR description", "write the commit message". Never commits before the ship instruction. Never merges.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/ship/scripts/preflight.ts" *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/ship/scripts/voice-lint.ts" *)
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

- `problems` not empty: stop. Report each problem in one line with its fix. These problems have a way forward:
  - `no-merge-base`: run the fetch command in its message, then run preflight again.
  - `too-big`: suggest `/slice` to cut the change into PRs under the limit. Continue only if the user says "ship anyway". Put "over the size limit" in the report.
  - `cutoff`: continue only if the user types "override". Put "after cutoff" in the report.
  - `feature-branch-missing`: this is a slice branch (`feature/<slug>--<slice>`) of a big feature, and `feature/<slug>` is not on origin yet. Run the fetch, push and fetch commands in its message (the ship instruction covers them), then run preflight again. The push creates the feature branch from the integration branch on origin; it pushes no local commits.
  - `on-feature-branch`: you are on the feature branch itself, and the work must go on a slice branch. Run `git switch -c <featureBranch>--<short-slug>` (the changes come along), then run preflight again.
- `onBase` is true: create a branch first with `git switch -c <type>/<short-slug>`. Put the Jira key in the slug if there is one. This keeps the working tree as it is.
- The user names a base ("ship to hotfix"): run preflight with `--base <branch>`.
- Keep `base`, `featureBranch`, `ghEnv`, `jira`, `jiraKey`, `jiraProject`, `voiceFile`, `bannedWords`, `logStyle`, `recentSubjects` and `uiFiles` for the next steps.

`ghEnv` is a shell prefix, for example `GH_TOKEN="$(gh auth token --user work-account)"`. Write it in front of a `git` or `gh` command in one Bash call, so the token applies to that command only. A `ssh-remote` warning means that `git push` uses the SSH key and not `ghEnv`.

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
4. Run `<ghEnv> gh pr create --base <base> --head <branch> --title "<title>" --body-file <file>`.

### 7. Report

Three lines, nothing else, in the same goofy, warm register as the voice file (for example "yo, PR's up", "yalla", "<3"):

1. The PR URL.
2. Risk, in a few words, plus any override ("over the size limit", "after cutoff").
3. One next action for the user.

## Final PR of a big feature

"/ship final", "ship the feature" or "open the final PR" on a feature branch (`feature/<slug>`): run preflight with `--final`. It stops when a slice PR into the feature branch is still open (`feature-not-done`), when the branch has local commits or tracked changes that are not on origin (`final-unreviewed`, `final-dirty`), or when it cannot check (`final-unchecked`, `final-not-pushed`). Report each one and stop. The `feature-merge` warning replaces `too-big`. Skip steps 3 and 4 (lint and commits) and step 5 (push): the branch is already on origin. In the PR body, add `### Slices` after "How to review", with each merged slice PR: `<ghEnv> gh pr list --base <featureBranch> --state merged --limit 100 --json number,title`.

## Never

- Commit before the ship instruction, or for a later change on an old instruction.
- Merge, use `--admin`, skip hooks with `--no-verify`, or force push.
- Revert, stash, reset or check out the user's working-tree changes.
- Switch the global gh account. Use `ghEnv` for each command.
- Claim a check that did not run.

## Text mode

For "write the PR description" or "write the commit message": run preflight for `logStyle` and `jiraKey`. Its problems do not stop text mode. Write the text from the voice file, and run voice-lint on it. Print the text. Do not commit, push or open a PR.
