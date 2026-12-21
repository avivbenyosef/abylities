#!/usr/bin/env bash
# A small React repo on develop with a cases table. No session and no plan yet.
set -euo pipefail
git init -q -b develop .
git config user.name "Eval"
git config user.email "eval@example.com"
mkdir -p src/components
cat > src/components/CasesTable.tsx <<'TSX'
export type Case = { id: string; title: string; status: "open" | "closed" };

export function CasesTable({ cases }: { cases: Case[] }) {
  return (
    <table>
      <tbody>
        {cases.map((c) => (
          <tr key={c.id}><td>{c.title}</td><td>{c.status}</td></tr>
        ))}
      </tbody>
    </table>
  );
}
TSX
echo "# cockpit" > README.md
# Session state and plans live in .state/ inside the temp repo, never in the real home folder.
# The night window 06:00-06:00 is empty, so the eval never runs "at night".
printf '{ "stateDir": "%s/.state", "cutoffTime": "06:00" }\n' "$PWD" > .abylities.json
printf '.abylities.json\n.state/\n' >> .git/info/exclude
git add -A && git commit -qm "feat(cockpit): add the cases table (PROJ-420)"
