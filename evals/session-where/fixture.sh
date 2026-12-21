#!/usr/bin/env bash
# A running session on the drawer goal. The branch has 2 commits that are not
# pushed (no remote) and 1 changed file that is not committed.
set -euo pipefail
git init -q -b develop .
git config user.name "Eval"
git config user.email "eval@example.com"
mkdir -p src/components
cat > src/components/Drawer.tsx <<'TSX'
export function Drawer({ open }: { open: boolean }) {
  return open ? <aside className="drawer">case details</aside> : null;
}
TSX
echo "# cockpit" > README.md
# Session state lives in .state/ inside the temp repo, never in the real home folder.
# The night window 06:00-06:00 is empty, so the eval never runs "at night".
printf '{ "stateDir": "%s/.state", "cutoffTime": "06:00" }\n' "$PWD" > .abylities.json
echo ".state/" >> .git/info/exclude
git add -A && git commit -qm "feat(cockpit): add the case drawer shell (PROJ-410)"

# A running session: goal "cockpit drawer", started 40 minutes ago, stops in 2 hours.
mkdir -p .state
node -e '
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const session = { version: 1, startedAt: iso(now - 40 * 60e3), stopAt: iso(now + 120 * 60e3), paused: false, pausedUntil: null, endedAt: null,
  goals: [{ text: "cockpit drawer", repo: "cockpit", branch: "feat/PROJ-411-drawer-api", startedAt: iso(now - 40 * 60e3), doneAt: null }], overrides: [] };
require("node:fs").writeFileSync(".state/session.json", JSON.stringify(session, null, 2));
'
git switch -qc feat/PROJ-411-drawer-api
cat > src/api.ts <<'TS'
export async function fetchCase(id: string) {
  return (await fetch(`/api/cases/${id}`)).json();
}
TS
git add -A && git commit -qm "feat(cockpit): add the case fetch helper (PROJ-411)"
sed -i.bak 's/case details/{children}/' src/components/Drawer.tsx && rm src/components/Drawer.tsx.bak
git add -A && git commit -qm "feat(cockpit): render children in the drawer (PROJ-411)"
echo "// TODO: loading state" >> src/components/Drawer.tsx
