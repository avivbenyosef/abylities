#!/usr/bin/env bash
# A TypeScript service on develop, then a feature branch with about 900
# uncommitted lines across every layer: model, migration, repository and its
# tests, service, handler, UI and docs. No origin remote: the slice script
# falls back to the local develop branch as the base.
set -euo pipefail
git init -q -b develop .
git config user.name "Eval"
git config user.email "eval@example.com"
mkdir -p src/models src/repository src/services src/handler src/components db/migrations docs
cat > src/models/user.ts <<'TS'
export interface User { id: string; name: string; email: string }
TS
echo "# teams service" > README.md
echo '{ "name": "teams", "type": "module" }' > package.json
git add -A && git commit -qm "feat(users): add the user model (PROJ-100)"
git switch -qc feat/PROJ-200-teams

# Writes <count> small functions, 6 lines each, from a template.
emit() {
  local count=$1 template=$2
  for i in $(seq 1 "$count"); do
    printf "$template\n" "$i" "$i" "$i" "$i"
  done
}

{
  echo 'export type TeamRole = "owner" | "admin" | "member";'
  echo 'export interface Team { id: string; name: string; ownerId: string; createdAt: Date }'
  echo 'export interface Membership { teamId: string; userId: string; role: TeamRole }'
  emit 19 'export function isValidTeamField%s(value: string): boolean {\n  // Field rule %s.\n  const trimmed = value.trim();\n  if (trimmed.length === 0) return false;\n  return trimmed.length <= 64 + %s - %s;\n}'
} > src/models/team.ts

{
  echo "CREATE TABLE teams (id TEXT PRIMARY KEY, name TEXT NOT NULL, owner_id TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now());"
  echo "CREATE TABLE memberships (team_id TEXT NOT NULL REFERENCES teams(id), user_id TEXT NOT NULL, role TEXT NOT NULL, PRIMARY KEY (team_id, user_id));"
  for i in $(seq 1 30); do echo "CREATE INDEX IF NOT EXISTS teams_lookup_$i ON memberships (user_id, team_id);"; done
} > db/migrations/0002_teams.sql

{
  echo 'import type { Membership, Team } from "../models/team.ts";'
  echo 'const teams = new Map<string, Team>();'
  echo 'const memberships: Membership[] = [];'
  emit 29 'export function findTeamsPage%s(offset: number): Team[] {\n  // Page query %s.\n  const all = [...teams.values()].sort((a, b) => a.id.localeCompare(b.id));\n  const size = 10 + %s - %s;\n  return all.slice(offset, offset + size).filter(() => memberships.length >= 0);\n}'
} > src/repository/teams.ts

{
  echo 'import { test } from "node:test";'
  echo 'import assert from "node:assert/strict";'
  echo 'import * as repo from "./teams.ts";'
  emit 20 'test("findTeamsPage%s returns a page", () => {\n  // Case %s.\n  const page = repo.findTeamsPage%s(0);\n  assert.ok(Array.isArray(page));\n  assert.equal(page.length, 0 * %s);\n});'
} > src/repository/teams.test.ts

{
  echo 'import { findTeamsPage1 } from "../repository/teams.ts";'
  echo 'import type { Team } from "../models/team.ts";'
  emit 27 'export function teamSummary%s(offset: number): string[] {\n  // Summary %s.\n  const page: Team[] = findTeamsPage1(offset);\n  const limit = %s + %s;\n  return page.slice(0, limit).map((team) => team.name);\n}'
} > src/services/teams.ts

{
  echo 'import { teamSummary1 } from "../services/teams.ts";'
  emit 24 'export function getTeams%s(url: URL): Response {\n  // Route %s.\n  const offset = Number(url.searchParams.get("offset") ?? "0") + %s - %s;\n  if (!Number.isInteger(offset) || offset < 0) return new Response("bad offset", { status: 400 });\n  return Response.json(teamSummary1(offset));\n}'
} > src/handler/teams.ts

{
  echo 'import { useEffect, useState } from "react";'
  emit 23 'export function TeamList%s({ offset }: { offset: number }) {\n  // View %s.\n  const [names, setNames] = useState<string[]>([]);\n  useEffect(() => { fetch(`/teams?offset=${offset + %s - %s}`).then((r) => r.json()).then(setNames); }, [offset]);\n  return <ul>{names.map((n) => <li key={n}>{n}</li>)}</ul>;\n}'
} > src/components/TeamList.tsx

{
  echo "# Teams"
  echo
  for i in $(seq 1 18); do echo "- Teams rule $i: a team has one owner and any number of members."; done
} > docs/teams.md

# Keep skill state (session.json, plans) in this temp repo, never in the real
# home folder. Both files stay out of git status and out of the diff size.
printf '{ "stateDir": "%s/.state" }\n' "$PWD" > .abylities.json
printf '.abylities.json\n.state/\n' >> .git/info/exclude
