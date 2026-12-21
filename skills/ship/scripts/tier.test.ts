// Tests for the tier guess. Run: node --test skills/ship/scripts/

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { criticalReason, guessTier, isLowRiskFile, normalizeGlob, SKIM_MAX_LINES, splitCase, TIER_LABELS } from "./tier.ts";

const f = (path: string, lines = 10, counted = true) => ({ path, lines, counted });
const tier = (path: string, lines = 10, counted = true) => guessTier([f(path, lines, counted)], []).tier;

test("critical paths make a change T3, with the file and the reason", () => {
  const cases: [string, string][] = [
    ["src/auth/session.ts", "auth"],
    ["src/AuthProvider.tsx", "auth"],
    ["src/hooks/useAuth.ts", "auth"],
    ["src/authorization/policy.ts", "auth"],
    ["internal/authz/check.go", "auth"],
    ["app/controllers/sessions_controller.rb", "auth"],
    ["app/policies/admin_policy.rb", "auth"],
    ["middleware.ts", "auth"],
    ["src/jwtVerify.ts", "auth"],
    [".env.production", "secrets"],
    ["config/prod.env", "secrets"],
    [".envrc", "secrets"],
    [".npmrc", "secrets"],
    ["id_rsa", "secrets"],
    ["certs/server.pem", "secrets"],
    ["deploy/bucket-service-account.json", "secrets"],
    ["src/encryption.ts", "secrets"],
    ["src/billing/invoice.ts", "payments"],
    ["src/PaymentService.ts", "payments"],
    ["app/services/refund_service.rb", "payments"],
    ["db/migrations/0042_add_cases.sql", "database"],
    ["db/migrate/20240101120000_add_role_to_users.rb", "database"],
    ["prisma/schema.prisma", "database"],
    [".github/workflows/ci.yml", "ci-or-infra"],
    [".github/dependabot.yml", "ci-or-infra"],
    ["Dockerfile", "ci-or-infra"],
    ["Dockerfile.prod", "ci-or-infra"],
    ["docker/api.Dockerfile", "ci-or-infra"],
    ["docker-compose.prod.yml", "ci-or-infra"],
    ["compose.yaml", "ci-or-infra"],
    ["infra/main.tf", "ci-or-infra"],
    ["prod.tfvars", "ci-or-infra"],
    [".husky/pre-commit", "ci-or-infra"],
    ["CLAUDE.md", "agent-rules"],
    ["CLAUDE.local.md", "agent-rules"],
    ["packages/api/AGENTS.md", "agent-rules"],
    ["GEMINI.md", "agent-rules"],
    [".github/copilot-instructions.md", "agent-rules"],
    [".claude/settings.json", "agent-rules"],
    ["packages/web/.claude/commands/deploy.md", "agent-rules"],
    ["hooks/hooks.json", "agent-rules"],
    [".mcp.json", "agent-rules"],
    [".cursorrules", "agent-rules"],
    [".abylities.json", "agent-rules"],
  ];
  for (const [path, reason] of cases) assert.equal(criticalReason(path, []), reason, path);
  const guess = guessTier([f("src/ui/Button.tsx"), f("src/auth/login.ts")], []);
  assert.equal(guess.tier, "T3");
  assert.deepEqual(guess.reasons, ["src/auth/login.ts: auth"]);
  assert.equal(guess.label, TIER_LABELS.T3);
});

test("everyday names and content files do not look critical", () => {
  for (const path of [
    "skills/session/scripts/session.ts", "src/components/Drawer.tsx", "abylities.schema.json", "src/tokens/colors.ts",
    "src/author/Card.tsx", "README.md", "src/components/charts/BarChart.tsx", "src/graphql/subscriptions/onMessage.ts",
    ".env.example", "e2e/login.spec.ts", "tests/auth.test.ts", "tests/fixtures/seed.sql", "docs/auth.md",
    "docs/deploy/README.md", "src/i18n/en/login.json", "public/images/login.png",
  ]) {
    assert.equal(criticalReason(path, []), null, path);
  }
});

test("camelCase names split into words", () => {
  assert.equal(splitCase("src/AuthProvider.tsx"), "src/auth_provider.tsx");
  assert.equal(splitCase("src/useJWTVerify.ts"), "src/use_jwt_verify.ts");
});

test("criticalPaths globs add T3 paths, with folders, bare names and dotfiles", () => {
  assert.equal(criticalReason("src/pipeline/ingest.ts", ["src/pipeline/**"]), "criticalPaths src/pipeline/**");
  assert.equal(tier("src/pipeline/ingest.ts", 2), "T1");
  assert.equal(guessTier([f("src/pipeline/ingest.ts", 2)], ["src/pipeline/**"]).tier, "T3");
  for (const glob of ["src/pipeline", "src/pipeline/", "./src/pipeline/**", "/src/pipeline"]) {
    assert.equal(normalizeGlob(glob), "src/pipeline/**", glob);
    assert.ok(criticalReason("src/pipeline/a/b.ts", [glob]), glob);
  }
  assert.equal(normalizeGlob("*.proto"), "**/*.proto");
  assert.ok(criticalReason("db/x.proto", ["*.proto"]));
  assert.ok(criticalReason("src/pipeline/.hidden/x.ts", ["src/pipeline/**"]));
  assert.equal(criticalReason("src/other/x.ts", ["src/pipeline/**"]), null);
});

test("docs, tests, images and codegen only are T0; agent prompts and translations are not", () => {
  assert.equal(guessTier([f("README.md", 300), f("docs/setup.md"), f("src/a.test.ts"), f("evals/x/prompt.md"), f("public/logo.png", 0)], []).tier, "T0");
  assert.equal(tier("api/user.pb.go", 0, false), "T0");
  assert.equal(isLowRiskFile("go/handler_test.go", true), true);
  for (const path of ["skills/ship/SKILL.md", "skills/ship/references/voice.md", "commands/release.md", "agents/reviewer.md", "src/i18n/en/login.json", "app/page.mdx", "docs/conf.py", "CMakeLists.txt", "src/eval/interpreter.ts"]) {
    assert.equal(isLowRiskFile(path, true), false, path);
  }
  assert.equal(tier("skills/ship/SKILL.md", 5), "T1");
  assert.equal(guessTier([f("README.md"), f("src/a.ts", 1)], []).tier, "T1");
});

test("dependencies, build output and binaries are at least T2", () => {
  for (const path of ["package-lock.json", "yarn.lock", "go.sum", "requirements.txt", "vendor/github.com/x/y/client.go", "dist/index.js", "build/scripts/release.sh"]) {
    const guess = guessTier([f(path, 3, !/lock|go\.sum/.test(path))], []);
    assert.equal(guess.tier, "T2", path);
    assert.match(guess.reasons[0], /dependencies or build output/);
  }
  assert.deepEqual(guessTier([f("deploy-helper", 0, false)], []).reasons, ["deploy-helper: binary, symlink or not readable"]);
  assert.equal(guessTier([f("src/index.js", 0, false), f("README.md")], []).tier, "T2");
});

test("size splits the rest into T1 skim and T2 review", () => {
  assert.equal(tier("src/a.ts", SKIM_MAX_LINES), "T1");
  const t2 = guessTier([f("src/a.ts", SKIM_MAX_LINES), f("src/b.ts", 1)], []);
  assert.equal(t2.tier, "T2");
  assert.equal(t2.label.name, "T2 review this");
});

test("the labels say how much thinking each tier needs", () => {
  assert.deepEqual(Object.values(TIER_LABELS).map((l) => l.name), ["T0 auto-merge ok", "T1 skim this", "T2 review this", "T3 critical"]);
  for (const label of Object.values(TIER_LABELS)) assert.match(label.color, /^[0-9A-F]{6}$/);
});

test("the label table in SKILL.md matches the labels the script prints", () => {
  const skill = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "SKILL.md"), "utf8");
  for (const [tier, label] of Object.entries(TIER_LABELS)) {
    assert.ok(skill.includes(`| ${tier} | \`${label.name}\` | \`${label.color}\` | ${label.description} |`), `${tier} row in SKILL.md`);
  }
});
