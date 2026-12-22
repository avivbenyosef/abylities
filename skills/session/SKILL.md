---
name: session
description: Holds one work session - a contract set before work (goal, stop time, WIP cap), one-line parking of side quests, a 5-line where-are-we card, "next slice" to build a plan one slice at a time, and a wrap-up with a bookmark for next time. Use when the user types /session or says "start a session", "starting on X", "time box this", "wrap it up by 18:00", "stop at HH:MM", "park this", "park that", "side quest", "where are we", "bring me up to speed", "is this still going", "next slice", "next", "build the next slice", "wrap up", "I'm done for today".
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/session/scripts/session.ts" *), Bash(git status *), Bash(git log *), Bash(git switch *)
---

# Session

Use it on long work days. It fixes 5 things:

1. No stop time. The user sets one at the start. At that time, the skill offers a 3-minute wrap-up.
2. Side quests. "park that" saves the idea in one line, and the user goes back to the goal.
3. Lost thread. "where are we?" gives a 5-line card: goal, branch, PR, next action, waiting on.
4. Cold mornings. "wrap up" saves a note. The next session's start shows it as "Last time: ...".
5. What now, after a PR. "next slice" starts the next slice of the plan. No decision to make, one word to say.

A session is one sitting of work with one goal and one stop time. The user sets the rules while fresh. The skill holds them later, when it is 01:00 and the rules are hard to hold alone. The stop is a wrap-up, not a lockout.

Script paths below use `${CLAUDE_PLUGIN_ROOT}`. If it is not substituted (outside Claude Code), use the plugin root: the folder that holds `abylities.schema.json`. Write `S` below as `node "${CLAUDE_PLUGIN_ROOT}/skills/session/scripts/session.ts"`.

Every command prints JSON. When `night` is `true` in any output, the night rules apply (see "Night").

## Which command

| The user says | Command |
|---|---|
| "starting on X", "time box this", "wrap it up by 18:00", "start a session" | `start` |
| "stop at 19:00 instead", "give me another hour" (a session is running) | `start --stop` |
| "park this", "park that", "side quest", "later: X" | `park` |
| "where are we", "bring me up to speed", "is this still going", "status" | `where` |
| "next slice", "next", "build the next slice" | `next` |
| "X is done", a goal's PR merged | `done` |
| "wrap up", "I'm done for today", "stop", the stop time is past | `stop` |

## Settings

The script reads them. Change them with `/abylities:settings` or in `~/.config/abylities.json`.

| Setting | Default | What it does |
|---|---:|---|
| `session.defaultHours` | 3 | Session length when the user gives no stop time. |
| `session.maxReprompts` | 3 | The most times the user asks again for the same fix (see "Guardrails"). |
| `session.staleDays` | 21 | A parked idea older than this is stale. |
| `wipCap` | 3 | The most open goals in one session. |
| `cutoffTime` | `00:30` | The night starts. It ends at 06:00. |
| `stateDir` | `~/.local/state/abylities` | `session.json`, `inbox.md`, `bookmarks.md` go here. |

## start: the contract

Write the contract before any other work, also when the same message asks for work.

1. Get the goal: one short sentence from the user's words, for example "cockpit drawer". Get the stop time as `HH:MM` when the user names one ("by 18:00", "until 6pm" → `18:00`). No stop time: leave out `--stop`.
2. Run `S start --goal "<goal>" [--stop HH:MM]`.
3. `ok` is `true`: reply with the `line` value in backticks, for example `` `cockpit drawer | WIP 1/3 | stop 18:00` ``. Add one line for each of these when they are set:
   - `lastBookmark`: "Last time: <bookmark>". This is how the user picks up where they stopped.
   - `leftOpenFromLastSession`: "Still open from last time: <goals>".
4. Problems:
   - `after-cutoff`: say it is wind-down time: finish or park only. Start nothing. Run `start` again with `--override` only when the user types "override". The script logs each override.
   - `wip-full`: list `openGoals`. Ask one question: which one to finish (`done`) or park (`park --goal`) first.
   - `bad-stop-time`, `no-goal`: ask for the missing part in one question.
   - `busy`: run the same command again once.
5. Then do the work the user asked for, if any. Look at the goal first:
   - **New feature work** ("add X", "build X", "integrate X", "support X", a link to docs for something new) and no file in `plans.files` is about it: run the slice skill in plan mode. Stop at its one question. Write no code, create no branch and start no build workflow until the user approves the plan.
   - A fix, a review, a small edit, or a goal that has a plan file: do the work.

In a running session:
- A new goal adds a goal. It counts against `wipCap`.
- Only a new stop time ("stop at 19:00 instead"): run `S start --stop HH:MM` with no `--goal`. It moves the stop time and adds nothing (`stopMoved` is `true`).
- A session past its stop time is over: `start` writes a new contract, and `leftOpenFromLastSession` lists what was left.

## park: one line, then back

A side quest is an idea that is not the goal. Park it; never start it.

1. Run `S park --idea "<the idea in a few words>" --minutes <your guess of agent minutes>`.
2. Reply with one line: `parked: <idea>. back to <backTo>.` When `backTo` is null: `parked: <idea>.`

Do not plan, size, design or discuss the parked idea. Do not ask about it. The user reads `inbox.md` later.

To park one of the session's open goals (for example after `wip-full`), run `S park --goal <number or a word from it>`. It moves the goal to `inbox.md` and frees its WIP slot. Reply with the new `line`.

## where: the 5-line card

`where` changes nothing: no file, no git command that writes, no session change.

1. Run `S where`.
2. Add what you know from this conversation: a background task, agent or workflow that you started and that is still running, with an ETA in agent minutes.
3. Print the card. Five lines at most, in this order:

```
Goal: <first open goal> · slice <plan.done>/<plan.total> (~<plan.minutesLeft> min of work) · stop <stopAt> (<minutesLeft> min left) · WIP <open>/<wipCap>
Branch: <branch> in <repo> · <changedFiles> changed files · <ahead> commits not pushed
PR: #<n> <state>, <review or checks> | no PR yet
Next: <one action the user can do now>
Waiting on: <running jobs with ETA, blockers> | nothing
```

- `Next` is one action with one verb, doable now. No "then", no "and". Example: `Next: finish the loading state in src/components/Drawer.tsx`.
- `session` is null: the first line is `Goal: no session. Start one: "starting on <X>, stop at HH:MM"`.
- `session.stopped` is `true`: the first line is `Goal: session stopped, shipping paused until <pausedUntil>`. `Next` is to start a new session, never the wrap-up.
- `session.over` is `true` (it ran more than 6 hours past its stop time without a stop): the first line is `Goal: last session ran past <stopAt>`. `Next` is the wrap-up.
- `session.pastStop` is `true`: write `stop <stopAt> (past)`. `Next` is the wrap-up the first time in this session. After that, give the next work action.
- `upstream` is null: write `not pushed`. `ghChecked` is `false`: write `PR: not checked`.
- `plan` is null: leave out the `slice` part. `plan.started` is set: `Next` is to finish that slice. Else `plan.next` is set: `Next` is `say "next slice" for slice <n>: <title>`.
- `staleCount` above 0: add it to `Waiting on` as `<n> stale ideas in inbox.md`.

**Repeated request.** If the user sends the same request again while your run for it is still going, do not start a second run. Reply `still running, ETA <n> min` and what it does now.

## next: the build loop

The loop is: slice plans → "next slice" builds one slice → ship opens its PR → "merge it" → "next slice" again. The plan's **Progress** list holds the place: `[ ]` not started, `[~]` started, `[x]` shipped.

1. Run `S next`. Add `--slice <n>` when the user names a slice. The first "next slice" on a plan is the user's approval of the plan.
2. `no-branch`: the output's `slice` is the slice to start. Name its branch: the slice branch from the plan's **Feature branch** section, or `<type>/<short-slug>` from the slice title. Run `S next --branch <name>` (plus the same `--slice`).
3. `ok` is `true` (`progress` has `done`, `total`, `next` and `minutesLeft`):
   - `resumed` is `true`: this branch already builds the slice. Go on with it.
   - Else create the branch with `git switch -c <name>`. Start it from the plan's base: the integration branch, or the feature branch of a big feature. When the slice depends on a slice whose PR is still open, start it from that PR's branch (`gh pr view <n> --json headRefName`), so that ship stacks the new PR on it. Then build the slice as the plan says: its files, its tests, green alone.
   - Reply with one line first: `slice <n>/<total>: <title> · est <est> min`.
4. When the slice is built and its checks pass, stop. Reply `slice <n>/<total> built. say ship it`. Do not commit: the user's ship instruction does that.
5. Problems:
   - `past-stop`: offer the wrap-up instead. Start the slice only when the user types "override", then run the same command with `--override`.
   - `after-cutoff`: wind-down time. Finish or park only. The same "override" rule applies.
   - `session-stopped`: say that the session is stopped and that "starting on ..." starts a new one.
   - `slice-started`: that slice is already being built on another branch (`slice.branch`). Say so, and offer the next slice that is not started.
   - `no-plan`: this repo has no plan. Offer the slice skill.
   - `plan-done`: every slice is shipped. When the last PR merges, run `done` for the goal.

`next` resumes only the slice started on the current branch. Another worktree can build another slice of the same plan at the same time. A slice that is already started never restarts: past the stop time or at night it still resumes, but after a wrap-up (`stop`) nothing starts or resumes.

## done

When a goal is finished (its PR merged, the last slice of its plan merged, or the user says so), run `S done --goal <number or a word from it>`. With one open goal, `--goal` is not needed. Reply with the new `line`.

## stop: the wrap-up

The wrap-up takes 3 minutes at most. Start it when the user asks, or offer it once when `pastStop` or `over` is `true`. Do not offer it again in the same session.

1. Run `S where` for the facts.
2. Write one bookmark line: the first action for next time, with a file, command or PR. Example: "run `npm test -- drawer.spec.ts`, then wire the drawer to /api/cases". Not: "continue the drawer".
3. Run `S stop --bookmark "<bookmark>"`.
4. Reply with these lines from `wrapUp`, and leave out the empty ones:

```
Merged: #<n> <title>, ...
Parked: <n> ideas (inbox.md)
Not done: <goals>
Bookmark: <bookmark>
Shipping is paused until <shippingPausedUntil>. "starting on ..." starts a new session.
```

`stop` pauses the ship skill until 06:00. A new `start` ends the pause at once.

## Night

From `cutoffTime` to 06:00 (`night` is `true`):

1. No new goals: `start` refuses without "override".
2. No merges to `main` or `master`. Ship also blocks PRs to them.
3. Finish the current step or park it. Offer the wrap-up once.

One "override" from the user allows one action. Never override for the user.

## Guardrails

- **Re-prompts.** When the user asks for the same fix `maxReprompts` times and it still fails, stop changing code. Name the assumption that may be wrong. Ask one question that tests it.
- **Break.** After 8 approvals in a row of 5 words or fewer ("yes", "go", "ok ship it"), offer a break once: "8 quick yeses in a row. Break, or keep going?" If the user says no, do not offer it again in this session.

## Status line (optional)

The `line` command prints one line for a status line, for example `cockpit drawer | WIP 1/3 | stop 18:00`. When the user asks for it in the status line, show this `statusLine` setting for `~/.claude/settings.json`, and edit the file only when the user says to:

```json
{ "statusLine": { "type": "command", "command": "node \"$(ls -d ~/.claude/plugins/cache/abylities/abylities/*/ | sort -V | tail -1)skills/session/scripts/session.ts\" line" } }
```

## Never

- Start, plan or discuss a parked idea.
- Edit `session.json`, `inbox.md` or `bookmarks.md` other than through the script.
- Change files or run a git or gh command that changes something as part of `park`, `where`, `done` or `stop`. The user's own work after `start` follows the user's request and the other skills, such as ship.
- Ask more than one question in one reply.
- Type "override" for the user, or treat "yes" as an override.
