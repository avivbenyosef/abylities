#!/usr/bin/env bash
# A small React repo on develop. No session yet.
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
