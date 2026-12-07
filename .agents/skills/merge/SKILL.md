---
name: merge
description: >-
  Merge the current changes into main for the abylities repository via a GitHub
  pull request after running required repository checks. Invoke only when the
  user explicitly requests merging or landing changes (such as via /merge or an
  explicit merge request), never merely for code review, branch preparation,
  running checks, or skill installation.
disable-model-invocation: true
metadata:
  delta-action: land
---

# Merge into `main`

Merge the user's requested changes in `abylities` into `main` on `origin` (`avivbenyosef/abylities`) through a GitHub pull request, verifying repository conventions, local validation, and required remote checks before merging.

Once invoked for an explicit merge request (including `/merge`), proceed directly through this workflow. Do not ask the user again whether they want to merge or claim you are waiting for an explicit merge request. Stop only for genuine blockers: missing GitHub write access, unresolved scope or unrelated dirty changes, merge/rebase conflicts, unmet repository policy requirements, or failing/pending/unverifiable checks.

## 1. Preflight and GitHub Access Check

1. Inspect repository state and remotes (never publish to the `local` remote; publish only to `origin`):
   ```sh
   git --no-optional-locks status --short --branch
   git remote -v
   ```
   Verify `origin` points to `avivbenyosef/abylities`.
2. Verify live repository settings and that the active `gh` account has write permission before any remote mutation:
   ```sh
   gh repo view avivbenyosef/abylities --json defaultBranchRef,viewerPermission,mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed,deleteBranchOnMerge
   gh api repos/avivbenyosef/abylities/rules/branches/main
   ```
   - `viewerPermission` must be `ADMIN`, `MAINTAIN`, or `WRITE`. If it is `READ` or unavailable, run `gh auth status` to identify the active account, stop without changing global `gh` authentication, and ask the user to switch or authenticate an account with write access to `avivbenyosef/abylities`.
   - Use the live `defaultBranchRef.name` (currently `main`) as the target branch.
3. Fetch the latest target branch from `origin`:
   ```sh
   git fetch origin main
   ```

## 2. Prepare Branch and Commits

1. Inspect uncommitted changes (`git diff`, `git --no-optional-locks status --short`).
   - If there are no uncommitted changes and no commits ahead of `origin/main`, report that there is nothing to merge and stop.
   - If unrelated modifications or untracked files exist that do not belong to the requested change, do not silently include or discard them; stop and clarify scope with the user.
2. Ensure changes are on a dedicated branch rather than pushing directly to `main`:
   - If currently on `main`, create a descriptive kebab-case branch from the current state (for example, `git checkout -b <branch-name>`).
   - If already on a feature branch, stay on it.
3. Stage only the intended files and commit non-interactively if uncommitted changes remain:
   ```sh
   git add <paths>
   GIT_EDITOR=true git commit -m "<concise imperative summary>"
   ```
4. Bring the branch up to date with `origin/main` if it is behind:
   ```sh
   GIT_EDITOR=true git merge --no-edit origin/main
   ```
   - **Conflict policy (pause for user)**: If any merge or rebase conflict occurs—either locally here or reported on the pull request—do **not** resolve it automatically. Abort the in-progress local merge (`git merge --abort`) if needed to keep the working tree clean, report the conflicting files and that the changes have not merged, and wait for the user's decision.

## 3. Repository Policy Checks and Local Verification

Apply checks proportional to what changed, verified against the final commit state to be merged.

### Policy Checklist (source: `.claude/CLAUDE.md`, `README.md`)

When files under `skills/` are added or modified, verify all of the following before merging:
- Each skill lives in `skills/<kebab-name>/SKILL.md` with frontmatter `name` matching `<kebab-name>` and a `description` stating what it does and when to trigger.
- `SKILL.md` is under 500 lines.
- `version` in `.claude-plugin/plugin.json` is bumped compared to `origin/main` (installed users stay pinned until `version` changes).
- An eval case exists in `evals/<case>/` (`prompt.md` + `graders/*.md`) verifying the skill fires, unless the user explicitly scopes this change as a skeleton/partial PR without evals.
- Any new skill settings are declared in `abylities.schema.json` (avoiding Claude Code's `userConfig`), and no secrets are stored in `.abylities.json`.
- No root `CLAUDE.md` was added (project instructions stay in `.claude/CLAUDE.md` so they do not ship inside the plugin).

If a required policy item is missing (such as an unbumped `plugin.json` version for a skill change), address it (or ask if the omission is intentional) and commit before proceeding.

### Required Local Validation

Run all applicable checks on the exact commit being merged and confirm exit code `0`:

1. **Plugin validation (always required)** — source: `.claude/CLAUDE.md`, `README.md`:
   ```sh
   claude plugin validate . --strict
   ```
2. **Settings schema/config validation (required when `scripts/config.ts`, `abylities.schema.json`, or `.abylities.json` changed)** — source: `scripts/config.ts`, `README.md`:
   ```sh
   node scripts/config.ts schema >/dev/null
   node scripts/config.ts validate
   node scripts/config.ts read >/dev/null
   ```
3. **Plugin evals (optional — only when explicitly requested by the user, since evals cost model calls)** — source: `README.md`, `evals/settings-fires/prompt.md`:
   ```sh
   claude plugin eval . --runs 1 --no-publish --trust-plugin
   ```
   Do not run paid evals unless the user asked for them, and never invoke `claude plugin eval` interactively without `--trust-plugin` in a non-interactive terminal.

**Fallback behavior**: If `claude` (or `node` when config/schema files changed) is missing or fails, do not bypass validation or treat partial results as passing. Stop and report the exact failure and that the changes have not merged.

## 4. Push, Open or Update PR, and Verify Remote Checks

1. Push the branch to `origin`:
   ```sh
   git push -u origin HEAD
   ```
2. Check for an existing open PR for this branch, or create one non-interactively targeting `main`:
   ```sh
   gh pr view --json number,url,state,baseRefName,headRefOid 2>/dev/null || \
     gh pr create --base main --title "<concise PR title>" --body "<summary of changes and checks run>"
   ```
3. Verify PR mergeability, reviews, and status checks against the exact pushed `HEAD` commit (`git rev-parse HEAD`):
   ```sh
   gh pr view <number> --json headRefOid,mergeStateStatus,mergeable,reviewDecision,statusCheckRollup
   ```
   - Confirm `headRefOid` matches the pushed commit SHA.
   - If `mergeable` is `CONFLICTING` or `mergeStateStatus` is `DIRTY`, **pause and report the conflict** to the user without resolving it.
   - If any status checks are present and pending, wait for them with `gh pr checks <number> --watch` (bounded by a reasonable timeout).
   - Require every required status check and review gate on the current `headRefOid` to pass. Never merge if a required check is failing, pending, missing, or unverifiable, or if required reviews are missing (`reviewDecision` is `REVIEW_REQUIRED` or `CHANGES_REQUESTED`).

## 5. Merge and Verify Destination State

1. Select the merge flag using the live repo settings inspected in Step 1:
   - Prefer `--merge` (matching repository PR history) when `mergeCommitAllowed` is `true`.
   - If merge commits are disabled in repo settings, fall back to `--squash` (if `squashMergeAllowed`) or `--rebase` (if `rebaseMergeAllowed`).
2. Merge the pull request non-interactively (respecting the repository's `deleteBranchOnMerge` setting rather than force-deleting branches unless requested):
   ```sh
   gh pr merge <number> --merge
   ```
3. Verify the merge landed on `origin/main`:
   ```sh
   gh pr view <number> --json state,mergedAt,mergeCommit,url
   git fetch origin main
   git merge-base --is-ancestor <merge-commit-oid> origin/main
   ```
   - Confirm `state` is `MERGED` and the merge commit is an ancestor of `origin/main`.
   - If the merge command fails or the PR is not `MERGED` on `origin/main`, report clearly that the changes have not merged and explain the blocker.
