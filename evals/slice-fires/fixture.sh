#!/usr/bin/env bash
# A small TypeScript repo with an integrations package: two integrations and a
# switch that picks one. The ask "design a plugin system" is bigger than the need.
set -euo pipefail
git init -q -b main .
git config user.name "Eval"
git config user.email "eval@example.com"
mkdir -p src/integrations
cat > src/integrations/types.ts <<'TS'
export interface Alert { title: string; severity: "low" | "high"; url: string }
TS
cat > src/integrations/slack.ts <<'TS'
import type { Alert } from "./types.ts";
export async function sendSlack(webhook: string, alert: Alert): Promise<void> {
  await fetch(webhook, { method: "POST", body: JSON.stringify({ text: `${alert.title} ${alert.url}` }) });
}
TS
cat > src/integrations/jira.ts <<'TS'
import type { Alert } from "./types.ts";
export async function createJiraIssue(baseUrl: string, token: string, alert: Alert): Promise<void> {
  await fetch(`${baseUrl}/rest/api/3/issue`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({ fields: { summary: alert.title, description: alert.url } }),
  });
}
TS
cat > src/integrations/index.ts <<'TS'
import { createJiraIssue } from "./jira.ts";
import { sendSlack } from "./slack.ts";
import type { Alert } from "./types.ts";

export type Target = { kind: "slack"; webhook: string } | { kind: "jira"; baseUrl: string; token: string };

export async function notify(target: Target, alert: Alert): Promise<void> {
  switch (target.kind) {
    case "slack":
      return sendSlack(target.webhook, alert);
    case "jira":
      return createJiraIssue(target.baseUrl, target.token, alert);
  }
}
TS
echo '{ "name": "alerts", "type": "module" }' > package.json
git add -A && git commit -qm "feat(integrations): send alerts to slack and jira"

# Keep skill state (session.json, plans) in this temp repo, never in the real
# home folder. Both files stay out of git status and out of the diff size.
printf '{ "stateDir": "%s/.state" }\n' "$PWD" > .abylities.json
printf '.abylities.json\n.state/\n' >> .git/info/exclude
