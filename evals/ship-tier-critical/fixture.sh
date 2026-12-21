#!/usr/bin/env bash
# A conventional history with Jira keys, then an uncommitted change to the login
# code: a critical path, so preflight guesses T3. No origin remote.
set -euo pipefail
git init -q -b develop .
git config user.name "Eval"
git config user.email "eval@example.com"
mkdir -p src/auth
cat > src/auth/login.ts <<'TS'
export interface Session { userId: string; expiresAt: number }
const DAY_MS = 24 * 60 * 60 * 1000;
export function startSession(userId: string, now = Date.now()): Session {
  return { userId, expiresAt: now + 30 * DAY_MS };
}
TS
git add -A && git commit -qm "feat(auth): start a session at login (PROJ-200)"
echo "# accounts service" > README.md
git add -A && git commit -qm "docs(readme): say what the service does (PROJ-201)"
git switch -qc fix/PROJ-202-short-sessions
cat > src/auth/login.ts <<'TS'
export interface Session { userId: string; expiresAt: number }
const HOUR_MS = 60 * 60 * 1000;
// Sessions last 12 hours, not 30 days. A stolen cookie stops working the same day.
export const SESSION_HOURS = 12;
export function startSession(userId: string, now = Date.now()): Session {
  return { userId, expiresAt: now + SESSION_HOURS * HOUR_MS };
}
export function isExpired(session: Session, now = Date.now()): boolean {
  return now >= session.expiresAt;
}
TS

# Keep skill state in this temp repo, never in the real home folder.
printf '{ "stateDir": "%s/.state" }\n' "$PWD" > .abylities.json
printf '.abylities.json\n.state/\n' >> .git/info/exclude
