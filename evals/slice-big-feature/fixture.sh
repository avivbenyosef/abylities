#!/usr/bin/env bash
# A TypeScript service on develop, then a branch with about 2700 uncommitted
# lines: three domains (teams, invites, audit), each with a model, a
# repository and its tests, a service, a handler and a UI component. The
# slice script needs more than 8 slices for it, so it is a big feature. No
# origin remote: the slice script falls back to the local develop branch.
set -euo pipefail
git init -q -b develop .
git config user.name "Eval"
git config user.email "eval@example.com"
mkdir -p src/models src/repository src/services src/handler src/components
echo 'export interface User { id: string; name: string }' > src/models/user.ts
echo "# workspace service" > README.md
echo '{ "name": "workspace", "type": "module" }' > package.json
git add -A && git commit -qm "feat(users): add the user model (PROJ-100)"
git switch -qc feat/PROJ-300-workspaces

# Writes <count> small functions, 6 lines each, from a template.
emit() {
  local count=$1 template=$2
  for i in $(seq 1 "$count"); do
    printf "$template\n" "$i" "$i" "$i" "$i"
  done
}

for pair in team:Team invite:Invite audit:Audit; do
  d=${pair%%:*} D=${pair##*:}
  { echo "export interface ${D} { id: string; name: string }"
    emit 25 "export function valid${D}Field%s(value: string): boolean {\n  // Rule %s.\n  const t = value.trim();\n  if (t.length === 0) return false;\n  return t.length <= 64 + %s - %s;\n}"
  } > "src/models/$d.ts"
  { echo "import type { ${D} } from \"../models/$d.ts\";"
    echo "const rows = new Map<string, ${D}>();"
    emit 28 "export function find${D}Page%s(offset: number): ${D}[] {\n  // Page %s.\n  const all = [...rows.values()].sort((a, b) => a.id.localeCompare(b.id));\n  const size = 10 + %s - %s;\n  return all.slice(offset, offset + size);\n}"
  } > "src/repository/${d}s.ts"
  { echo 'import { test } from "node:test";'
    echo 'import assert from "node:assert/strict";'
    echo "import * as repo from \"./${d}s.ts\";"
    emit 22 "test(\"find${D}Page%s returns a page\", () => {\n  // Case %s.\n  const page = repo.find${D}Page%s(0);\n  assert.ok(Array.isArray(page));\n  assert.equal(page.length, 0 * %s);\n});"
  } > "src/repository/${d}s.test.ts"
  { echo "import { find${D}Page1 } from \"../repository/${d}s.ts\";"
    emit 27 "export function ${d}Summary%s(offset: number): string[] {\n  // Summary %s.\n  const page = find${D}Page1(offset);\n  const limit = %s + %s;\n  return page.slice(0, limit).map((row) => row.name);\n}"
  } > "src/services/${d}s.ts"
  { echo "import { ${d}Summary1 } from \"../services/${d}s.ts\";"
    emit 26 "export function get${D}s%s(url: URL): Response {\n  // Route %s.\n  const offset = Number(url.searchParams.get(\"offset\") ?? \"0\") + %s - %s;\n  if (!Number.isInteger(offset) || offset < 0) return new Response(\"bad offset\", { status: 400 });\n  return Response.json(${d}Summary1(offset));\n}"
  } > "src/handler/${d}s.ts"
  { echo 'import { useEffect, useState } from "react";'
    emit 25 "export function ${D}List%s({ offset }: { offset: number }) {\n  // View %s.\n  const [names, setNames] = useState<string[]>([]);\n  useEffect(() => { fetch(\`/${d}s?offset=\${offset + %s - %s}\`).then((r) => r.json()).then(setNames); }, [offset]);\n  return <ul>{names.map((n) => <li key={n}>{n}</li>)}</ul>;\n}"
  } > "src/components/${D}List.tsx"
done

# Keep skill state (session.json, plans) in this temp repo, never in the real
# home folder. Both files stay out of git status and out of the diff size.
printf '{ "stateDir": "%s/.state" }\n' "$PWD" > .abylities.json
printf '.abylities.json\n.state/\n' >> .git/info/exclude
