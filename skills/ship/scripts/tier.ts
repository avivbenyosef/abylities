// Guesses how much thinking a review of the change needs, from its paths and size.
// Rules only: no model, and no code from the change runs. The agent may raise the
// tier after it reads the diff, never lower it. A false low (a risky change with a
// low tier) is worse than a false high, so unknown files never count as low risk.
//
//   T0  auto-merge ok: docs, tests, images and codegen output only
//   T1  skim this: small and local
//   T2  validate it: a normal change, dependencies, build output, binaries
//   T3  read it carefully: auth, secrets, payments, data, CI and infra, agent rules, or a critical path

import { matchesGlob } from "node:path";

export type Tier = "T0" | "T1" | "T2" | "T3";

export interface TierLabel {
  name: string;
  color: string;
  description: string;
}

export interface TierGuess {
  tier: Tier;
  label: TierLabel;
  reasons: string[];
}

export const TIER_LABELS: Record<Tier, TierLabel> = {
  T0: { name: "T0", color: "0E8A16", description: "Docs, tests, images or codegen output only. Safe to merge without reading." },
  T1: { name: "T1", color: "8FD694", description: "Small and local. Skim the diff." },
  T2: { name: "T2", color: "FBCA04", description: "A normal change. Check that it works. The code itself needs no line-by-line read." },
  T3: { name: "T3", color: "B60205", description: "Auth, secrets, payments, data, infra or a critical path. Read the code carefully." },
};

// At or under this many counted lines, a change that is not T0, T2 or T3 is T1.
export const SKIM_MAX_LINES = 50;

interface Rule {
  pattern: RegExp;
  reason: string;
  // false: a name rule. It does not apply to docs, tests, images or translations,
  // so "docs/auth.md" or "e2e/login.spec.ts" are not critical.
  forContent: boolean;
}

// Patterns run on the path after splitCase: "src/AuthProvider.tsx" → "src/auth_provider.tsx".
const W = "(^|[/_.-])";
const E = "([/_.-]|$)";
const CRITICAL: Rule[] = [
  { reason: "agent-rules", forContent: true, pattern: /(^|\/)(claude|agents|gemini)(\.local)?\.md$|(^|\/)\.claude\/|(^|\/)\.cursor\/rules\/|(^|\/)\.(cursorrules|windsurfrules|mcp\.json)$|^\.github\/(copilot-instructions\.md|instructions\/)|(^|\/)hooks\/hooks\.json$|(^|\/)\.abylities(\.json|\/)/ },
  { reason: "secrets", forContent: true, pattern: /(^|\/)\.env(\.(?!(example|sample|template|dist)$)[^/]+)?$|(^|\/)[^/]+\.env$|(^|\/)\.envrc$|\.(pem|key|p12|pfx|jks|keystore)$|(^|\/)(\.npmrc|\.netrc|\.pypirc)$|(^|\/)id_(rsa|dsa|ecdsa|ed25519)|(^|\/)\.ssh\/|service[-_]account|credentials?\.json$/ },
  { reason: "ci-or-infra", forContent: true, pattern: /^\.github\/(workflows|actions)\/|^\.github\/[^/]+\.ya?ml$|(^|\/)[^/]*dockerfile[^/]*$|(^|\/)(docker[-_])?compose[^/]*\.ya?ml$|(^|\/)(jenkinsfile|\.gitlab-ci\.yml|azure-pipelines\.ya?ml|bitbucket-pipelines\.yml|\.travis\.yml|cloudbuild\.ya?ml|fly\.toml|vercel\.json|netlify\.toml|procfile|serverless\.ya?ml|kustomization\.ya?ml|codeowners|action\.ya?ml|\.pre-commit-config\.yaml)$|^\.(circleci|buildkite|husky)\/|\.(tf|tfvars|hcl)$/ },
  { reason: "ci-or-infra", forContent: false, pattern: /(^|\/)(terraform|helm|k8s|kubernetes|infra|deploy|deployment|ansible)\/|^charts\// },
  { reason: "database", forContent: false, pattern: /(^|\/)(migrations?|migrate|alembic|prisma|drizzle|liquibase|flyway)\/|\.sql$|(^|\/)schema\.(prisma|rb)$/ },
  { reason: "auth", forContent: false, pattern: new RegExp(`${W}(auth|authn|authz|authenticat\\w*|authori[sz]\\w*|oauth\\w*|oidc|saml|sso|login|logout|signin|signup|passwords?|permissions?|rbac|acl|jwt|credentials?|devise)${E}|(^|/)policies/|(^|/)(src/)?middleware\\.[jt]sx?$|sessions_controller`) },
  { reason: "secrets", forContent: false, pattern: new RegExp(`${W}(secrets?|crypto|encrypt\\w*|decrypt\\w*|cipher|kms|vault)${E}`) },
  { reason: "payments", forContent: false, pattern: new RegExp(`${W}(payments?|billing|stripe|paypal|braintree|invoices?|checkout|refunds?)${E}`) },
];

// Code for an agent, not docs: skill files, prompts, plugin commands and agents.
const AGENT_PROMPTS = /(^|\/)skill\.md$|(^|\/)prompts?\/|(^|\/)(references|commands|agents)\/[^/]+\.md$/;
const DOCS = /\.(md|rst|adoc)$|(^|\/)(readme|license|changelog|notice|authors|contributing)(\.txt)?$/;
const TESTS = /\.(test|spec)\.[a-z]+$|_test\.(go|py)$|(^|\/)test_[^/]+\.py$|(^|\/)(__tests__|tests?|e2e|__snapshots__)\/|^evals?\/|\.snap$/;
const IMAGES = /\.(png|jpe?g|gif|webp|ico|avif)$/;
const TRANSLATIONS = /(^|\/)(i18n|locales?|translations?|lang)\//;
// Real codegen output. Lockfiles, vendor/, dist/ and build/ are not here: they
// change what runs.
const CODEGEN = /\.(pb|gen|generated)\.[a-z]+$|_gen\.go$|(^|\/)(__generated__|generated)\//;
const DEPENDENCIES_OR_BUILD = /(^|\/)(package-lock\.json|bun\.lockb?|pnpm-lock\.yaml|yarn\.lock|go\.sum|go\.mod|cargo\.lock|poetry\.lock|uv\.lock|gemfile\.lock|composer\.lock|requirements[^/]*\.txt|constraints[^/]*\.txt)$|(^|\/)(vendor|dist|build)\/|\.min\.(js|css)$/;

// "src/AuthProvider.tsx" → "src/auth_provider.tsx", so a camelCase word has a boundary.
export function splitCase(path: string): string {
  return path.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/([A-Z])([A-Z][a-z])/g, "$1_$2").toLowerCase();
}

function isContent(p: string): boolean {
  return !AGENT_PROMPTS.test(p) && (DOCS.test(p) || TESTS.test(p) || IMAGES.test(p) || TRANSLATIONS.test(p));
}

// "./src/pipeline/" → "src/pipeline/**", "*.proto" → "**/*.proto".
export function normalizeGlob(glob: string): string {
  let g = glob.trim().replace(/^\.\//, "").replace(/^\/+/, "");
  if (g.endsWith("/")) g += "**";
  else if (!/[*?[{]/.test(g) && !/\.[^/]+$/.test(g.split("/").at(-1) ?? "")) g += "/**";
  if (!g.includes("/")) g = `**/${g}`;
  return g;
}

function matchesCriticalPath(path: string, glob: string): boolean {
  const g = normalizeGlob(glob);
  // matchesGlob skips dot segments under "**": also try the path with the dots removed.
  return matchesGlob(path, g) || matchesGlob(path.replace(/(^|\/)\.(?=[^/])/g, "$1"), g.replace(/(^|\/)\.(?=[^/])/g, "$1"));
}

export function criticalReason(path: string, criticalPaths: string[]): string | null {
  for (const glob of criticalPaths) {
    if (matchesCriticalPath(path, glob)) return `criticalPaths ${glob}`;
  }
  const p = splitCase(path);
  const content = isContent(p);
  return CRITICAL.find((rule) => (rule.forContent || !content) && rule.pattern.test(p))?.reason ?? null;
}

// Low risk: safe to merge without reading. Never true for a file whose lines were
// not counted unless it is codegen output: that covers binaries and symlinks.
export function isLowRiskFile(path: string, counted: boolean): boolean {
  const p = splitCase(path);
  if (CODEGEN.test(p)) return true;
  if (!counted) return false;
  // Translations skip the name rules, but copy that users read is not low risk.
  return isContent(p) && !TRANSLATIONS.test(p);
}

// At least T2: dependencies and build output change what runs, and nobody can skim
// a binary, a symlink or an unreadable file.
export function reviewReason(path: string, counted: boolean): string | null {
  const p = splitCase(path);
  if (DEPENDENCIES_OR_BUILD.test(p)) return "dependencies or build output";
  if (!counted && !CODEGEN.test(p)) return "binary, symlink or not readable";
  return null;
}

export function guessTier(files: { path: string; lines: number; counted: boolean }[], criticalPaths: string[]): TierGuess {
  const critical = files.flatMap((f) => {
    const reason = criticalReason(f.path, criticalPaths);
    return reason ? [`${f.path}: ${reason}`] : [];
  });
  if (critical.length > 0) return { tier: "T3", label: TIER_LABELS.T3, reasons: critical };

  const review = files.flatMap((f) => {
    const reason = reviewReason(f.path, f.counted);
    return reason ? [`${f.path}: ${reason}`] : [];
  });
  if (review.length > 0) return { tier: "T2", label: TIER_LABELS.T2, reasons: review };

  if (files.length > 0 && files.every((f) => isLowRiskFile(f.path, f.counted))) {
    return { tier: "T0", label: TIER_LABELS.T0, reasons: ["only docs, tests, images or codegen output"] };
  }

  const lines = files.filter((f) => f.counted).reduce((sum, f) => sum + f.lines, 0);
  if (lines <= SKIM_MAX_LINES) return { tier: "T1", label: TIER_LABELS.T1, reasons: [`${lines} lines, at or under ${SKIM_MAX_LINES}`] };
  return { tier: "T2", label: TIER_LABELS.T2, reasons: [`${lines} lines, over ${SKIM_MAX_LINES}`] };
}
