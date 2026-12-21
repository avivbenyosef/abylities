#!/usr/bin/env bash
# A small TypeScript service repo: conventional history with Jira keys,
# then an uncommitted change in the repository and handler layers.
# No origin remote: this case covers text mode only, not base or account choice.
set -euo pipefail
git init -q -b develop .
git config user.name "Eval"
git config user.email "eval@example.com"
mkdir -p src/repository src/handler
cat > src/repository/users.ts <<'TS'
export interface User { id: string; name: string }
const users = new Map<string, User>();
export function findUser(id: string): User | undefined {
  return users.get(id);
}
TS
cat > src/handler/users.ts <<'TS'
import { findUser } from "../repository/users.ts";
export function getUser(id: string): Response {
  const user = findUser(id);
  if (!user) return new Response("not found", { status: 404 });
  return Response.json(user);
}
TS
git add -A && git commit -qm "feat(users): read a user by id (PROJ-100)"
echo "# users service" > README.md
git add -A && git commit -qm "docs(readme): say what the service does (PROJ-101)"
git switch -qc feat/PROJ-102-list-users
cat >> src/repository/users.ts <<'TS'

export interface Page { items: User[]; nextCursor: string | null }

// Users sorted by id. The cursor is the last id of the previous page.
export function listUsers(limit: number, cursor: string | null): Page {
  const sorted = [...users.values()].sort((a, b) => a.id.localeCompare(b.id));
  const start = cursor ? sorted.findIndex((u) => u.id > cursor) : 0;
  if (start === -1) return { items: [], nextCursor: null };
  const items = sorted.slice(start, start + limit);
  const last = items.at(-1);
  const hasMore = start + limit < sorted.length;
  return { items, nextCursor: hasMore && last ? last.id : null };
}
TS
cat >> src/handler/users.ts <<'TS'

import { listUsers } from "../repository/users.ts";

const MAX_LIMIT = 100;

export function getUsers(url: URL): Response {
  const rawLimit = Number(url.searchParams.get("limit") ?? "20");
  if (!Number.isInteger(rawLimit) || rawLimit < 1) {
    return new Response("limit must be a positive integer", { status: 400 });
  }
  const limit = Math.min(rawLimit, MAX_LIMIT);
  const cursor = url.searchParams.get("cursor");
  return Response.json(listUsers(limit, cursor));
}
TS

# Keep skill state (session.json, plans) in this temp repo, never in the real
# home folder. Both files stay out of git status and out of the diff size.
printf '{ "stateDir": "%s/.state" }\n' "$PWD" > .abylities.json
printf '.abylities.json\n.state/\n' >> .git/info/exclude
