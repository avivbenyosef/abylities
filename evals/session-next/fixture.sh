#!/usr/bin/env bash
# A running session and a plan with 2 slices: slice 1 shipped, slice 2 not started.
set -euo pipefail
git init -q -b main .
git config user.name "Eval"
git config user.email "eval@example.com"
mkdir -p src
cat > src/slug.ts <<'TS'
export function slugify(text: string): string {
  return text.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}
TS
cat > src/title.ts <<'TS'
export function pageTitle(name: string): string {
  return `Notes: ${name}`;
}
TS
# Session state lives in .state/ inside the temp repo, never in the real home folder.
# The night window 06:00-06:00 is empty, so the eval never runs "at night".
printf '{ "stateDir": "%s/.state", "cutoffTime": "06:00" }\n' "$PWD" > .abylities.json
echo ".state/" >> .git/info/exclude
git add -A && git commit -qm "Add the slugify helper"

mkdir -p ".state/plans/$(basename "$PWD")"
cat > ".state/plans/$(basename "$PWD")/2026-12-22-page-slugs.md" <<'MD'
# Page slugs

**Ask:** Give each page a URL slug from its name.

## Slices
| # | Title | Files | Est. lines | Tier guess | Depends on | Agent min |
|---|-------|-------|-----------:|------------|------------|----------:|
| 1 | Add the slugify helper | src/slug.ts | 10 | T1 | - | 5 |
| 2 | Add pageSlug next to pageTitle | src/title.ts: `pageSlug(name)` returns `slugify(name)` | 10 | T1 | 1 | 4 |

Total: 2 slices, about 9 agent minutes, uncalibrated (0 of 5 slices measured).

## Progress
- [x] 1. Add the slugify helper · est 5 · actual 3 · #7
- [ ] 2. Add pageSlug next to pageTitle · est 4

## Question
Approve the 2 slices?
MD

mkdir -p .state
node -e '
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const session = { version: 1, startedAt: iso(now - 30 * 60e3), stopAt: iso(now + 120 * 60e3), paused: false, pausedUntil: null, endedAt: null,
  goals: [{ text: "page slugs", repo: null, branch: "main", startedAt: iso(now - 30 * 60e3), doneAt: null }], overrides: [] };
require("node:fs").writeFileSync(".state/session.json", JSON.stringify(session, null, 2));
'
