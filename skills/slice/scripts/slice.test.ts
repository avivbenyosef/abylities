// Tests for the slice scripts. Run: node --test skills/slice/scripts/

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { classify, LAYERS, packSlices, testTarget, type LayeredFile } from "./diff-layers.ts";

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "diff-layers.ts");

function file(path: string, lines: number, counted = true): LayeredFile {
  return { path, lines, counted, ...classify(path) };
}

test("classify by suffix, directory and extension", () => {
  const cases: [string, string][] = [
    ["src/models/user.ts", "model"],
    ["db/migrations/0003_add_cursor.sql", "model"],
    ["src/users/user.schema.ts", "model"],
    ["src/repository/users.ts", "repository"],
    ["internal/store/pg.go", "repository"],
    ["src/users/users.service.ts", "service"],
    ["src/handler/users.ts", "handler"],
    ["src/api/v1/users/list.ts", "handler"],
    ["src/components/UserTable.tsx", "ui"],
    ["src/pages/users/index.ts", "ui"],
    ["src/app/page.tsx", "ui"],
    ["src/utils/strings.ts", "other"],
    ["README.md", "docs-config"],
    ["docs/models.md", "docs-config"],
    ["package.json", "docs-config"],
    [".github/workflows/ci.yml", "docs-config"],
  ];
  for (const [path, layer] of cases) assert.equal(classify(path).layer, layer, path);
});

test("the innermost matching directory wins", () => {
  assert.equal(classify("src/api/models/user.ts").layer, "model");
  assert.equal(classify("src/models/api/user.ts").layer, "handler");
});

test("a test file lands in the layer of its code", () => {
  assert.deepEqual(testTarget("src/repository/users.test.ts"), { path: "src/repository/users.ts", test: true });
  assert.deepEqual(testTarget("internal/store/pg_test.go"), { path: "internal/store/pg.go", test: true });
  assert.deepEqual(testTarget("tests/handlers/test_users.py"), { path: "handlers/users.py", test: true });
  assert.deepEqual(testTarget("src/__tests__/models/user.ts"), { path: "src/models/user.ts", test: true });
  assert.deepEqual(classify("src/handler/users.spec.ts"), { layer: "handler", test: true });
  assert.deepEqual(classify("src/handler/users.ts"), { layer: "handler", test: false });
});

test("slices follow layer order and stay at or under the cap", () => {
  const files = [
    file("src/components/A.tsx", 150),
    file("src/handler/users.ts", 120),
    file("src/models/user.ts", 90),
    file("src/repository/users.ts", 180),
    file("src/repository/users.test.ts", 100),
    file("src/users/users.service.ts", 160),
    file("README.md", 20),
  ];
  const slices = packSlices(files, 200, 15);
  for (const slice of slices) assert.ok(slice.lines <= 200, JSON.stringify(slice));
  const order = slices.map((s) => LAYERS.indexOf(s.layers[0]));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.equal(slices.reduce((sum, s) => sum + s.lines, 0), 820);
  assert.ok(slices.length >= 5);
});

test("a tiny slice joins a neighbour, a file over the cap stands alone", () => {
  const slices = packSlices([file("src/models/user.ts", 5), file("src/handler/users.ts", 60), file("src/components/Big.tsx", 450)], 200, 15);
  assert.equal(slices.length, 2);
  assert.deepEqual(slices[0].layers, ["model", "handler"]);
  assert.equal(slices[0].lines, 65);
  assert.equal(slices[1].overCap, true);
});

test("files that do not count add no lines", () => {
  const slices = packSlices([file("package-lock.json", 5000, false), file("package.json", 3)], 200, 15);
  assert.equal(slices.length, 1);
  assert.equal(slices[0].lines, 3);
  assert.equal(slices[0].overCap, false);
});

test("the script reads a real repo diff and changes nothing", () => {
  const repo = mkdtempSync(join(tmpdir(), "slice-test-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
  try {
    git("init", "-q", "-b", "main");
    git("config", "user.email", "t@example.com");
    git("config", "user.name", "t");
    writeFileSync(join(repo, "README.md"), "x\n");
    git("add", "README.md");
    git("commit", "-qm", "init");
    git("switch", "-qc", "feat/x");
    mkdirSync(join(repo, "src/models"), { recursive: true });
    mkdirSync(join(repo, "src/handler"), { recursive: true });
    writeFileSync(join(repo, "src/models/user.ts"), "a\n".repeat(150));
    writeFileSync(join(repo, "src/handler/users.ts"), "b\n".repeat(150));
    const statusBefore = git("status", "--porcelain");
    const out = JSON.parse(execFileSync(process.execPath, [SCRIPT, "--repo", repo], { encoding: "utf8" }));
    assert.equal(out.ok, true);
    assert.equal(out.base, "main");
    assert.equal(out.baseSource, "local-guess");
    assert.deepEqual(out.slices.map((s: { layers: string[] }) => s.layers[0]), ["model", "handler"]);
    assert.equal(git("status", "--porcelain"), statusBefore);
    assert.equal(git("branch", "--show-current").trim(), "feat/x");
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("a test file follows its code into the same slice", () => {
  const slices = packSlices([file("src/repository/users.test.ts", 60), file("src/repository/users.ts", 100), file("src/repository/alpha.ts", 150)], 200, 15);
  assert.deepEqual(slices.map((s) => s.files), [["src/repository/alpha.ts"], ["src/repository/users.ts", "src/repository/users.test.ts"]]);
});

test("package folders above a code root do not set the layer", () => {
  assert.equal(classify("apps/api/src/utils/x.ts").layer, "other");
  assert.equal(classify("packages/ui/src/utils/x.ts").layer, "other");
  assert.equal(classify("services/billing/handlers/pay.go").layer, "handler");
  assert.equal(classify("services/users.ts").layer, "service");
  assert.equal(classify("internal/db/queries.go").layer, "repository");
});

test("python, django, nest and ruby names", () => {
  const cases: [string, string][] = [
    ["shop/models.py", "model"],
    ["shop/views.py", "handler"],
    ["shop/serializers.py", "handler"],
    ["shop/urls.py", "handler"],
    ["shop/tasks.py", "service"],
    ["src/users/dto/create-user.dto.ts", "model"],
    ["src/users/auth.guard.ts", "handler"],
    ["src/app/user.component.ts", "ui"],
    ["app/models/user.rb", "model"],
  ];
  for (const [path, layer] of cases) assert.equal(classify(path).layer, layer, path);
  assert.deepEqual(testTarget("spec/models/user_spec.rb"), { path: "models/user.rb", test: true });
  assert.deepEqual(testTarget("shop/views_test.py"), { path: "shop/views.py", test: true });
  assert.equal(testTarget("src/ui/load-test.tsx").test, false);
});

test("a file over the cap keeps path order", () => {
  const slices = packSlices([file("src/models/a.ts", 50), file("src/models/b.ts", 900), file("src/models/c.ts", 50)], 400, 15);
  assert.deepEqual(slices.map((s) => s.files), [["src/models/a.ts"], ["src/models/b.ts"], ["src/models/c.ts"]]);
});

test("on the base branch with no remote, only uncommitted work is cut", () => {
  const repo = mkdtempSync(join(tmpdir(), "slice-base-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
  try {
    git("init", "-q", "-b", "main");
    git("config", "user.email", "t@example.com");
    git("config", "user.name", "t");
    writeFileSync(join(repo, "a.ts"), "x\n");
    git("add", "a.ts");
    git("commit", "-qm", "feat: init");
    git("branch", "develop");
    writeFileSync(join(repo, "b.ts"), "y\n".repeat(30));
    const out = JSON.parse(execFileSync(process.execPath, [SCRIPT, "--repo", repo], { encoding: "utf8" }));
    assert.equal(out.base, "main");
    assert.equal(out.baseSource, "current-branch");
    assert.deepEqual(out.files.map((f: { path: string }) => f.path), ["b.ts"]);
    assert.equal(out.totalLines, 30);
    assert.ok(out.warnings.some((w: { code: string }) => w.code === "on-base"));
    assert.deepEqual(out.recentSubjects, ["feat: init"]);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("a test under test/ sorts right after its code under src/", () => {
  const files = ["src/a/a.service.ts", "src/b/b.service.ts", "src/c/c.service.ts", "src/d/d.service.ts"].map((p) => file(p, 90));
  files.push(file("test/a/a.service.spec.ts", 30));
  const slices = packSlices(files, 100, 15);
  assert.deepEqual(slices[0].files, ["src/a/a.service.ts"]);
  assert.deepEqual(slices[1].files, ["test/a/a.service.spec.ts"]);
});

test("files at a package root do not take the package name as a layer", () => {
  assert.equal(classify("apps/api/package.json").layer, "docs-config");
  assert.equal(classify("apps/api/main.ts").layer, "other");
  assert.equal(classify("packages/ui/package.json").layer, "docs-config");
  assert.equal(classify("db/migrate/20240101_add_users.rb").layer, "model");
  assert.equal(classify("alembic/versions/001_users.py").layer, "model");
});

test("an unfetched integration branch from settings stops with a fix", () => {
  const repo = mkdtempSync(join(tmpdir(), "slice-setting-"));
  const home = mkdtempSync(join(tmpdir(), "slice-home-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
  try {
    git("init", "-q", "-b", "main");
    git("config", "user.email", "t@example.com");
    git("config", "user.name", "t");
    git("remote", "add", "origin", "https://github.com/acme/widgets.git");
    writeFileSync(join(repo, ".abylities.json"), JSON.stringify({ integrationBranches: [{ repo: "acme/widgets", branch: "develop" }] }));
    writeFileSync(join(repo, "a.ts"), "x\n");
    git("add", "-A");
    git("commit", "-qm", "init");
    const out = JSON.parse(execFileSync(process.execPath, [SCRIPT, "--repo", repo], { encoding: "utf8", env: { ...process.env, HOME: home } }));
    assert.equal(out.ok, false);
    assert.equal(out.problems[0].code, "setting-base-missing");
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("on the base branch with a remote, the on-base warning still shows", () => {
  const remote = mkdtempSync(join(tmpdir(), "slice-remote-"));
  const repo = mkdtempSync(join(tmpdir(), "slice-clone-"));
  const run = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });
  try {
    run(remote, "init", "-q", "--bare", "-b", "main");
    run(repo, "clone", "-q", remote, ".");
    run(repo, "config", "user.email", "t@example.com");
    run(repo, "config", "user.name", "t");
    writeFileSync(join(repo, "a.ts"), "x\n");
    run(repo, "add", "a.ts");
    run(repo, "commit", "-qm", "init");
    run(repo, "push", "-q", "origin", "main");
    run(repo, "remote", "set-head", "origin", "main");
    writeFileSync(join(repo, "b.ts"), "y\n".repeat(20));
    const out = JSON.parse(execFileSync(process.execPath, [SCRIPT, "--repo", repo], { encoding: "utf8" }));
    assert.equal(out.base, "origin/main");
    assert.ok(out.warnings.some((w: { code: string }) => w.code === "on-base"));
  } finally {
    rmSync(remote, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});

test("a slice branch is cut against its feature branch, and --base-only names the integration branch", () => {
  const remote = mkdtempSync(join(tmpdir(), "slice-remote-"));
  const repo = mkdtempSync(join(tmpdir(), "slice-clone-"));
  const run = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });
  const layers = (...args: string[]) => JSON.parse(execFileSync(process.execPath, [SCRIPT, "--repo", repo, ...args], { encoding: "utf8" }));
  try {
    run(remote, "init", "-q", "--bare", "-b", "main");
    run(repo, "clone", "-q", remote, ".");
    run(repo, "config", "user.email", "t@example.com");
    run(repo, "config", "user.name", "t");
    writeFileSync(join(repo, "a.ts"), "x\n");
    run(repo, "add", "a.ts");
    run(repo, "commit", "-qm", "init");
    run(repo, "push", "-q", "origin", "main");
    run(repo, "remote", "set-head", "origin", "main");
    run(repo, "switch", "-qc", "feature/teams--model");
    writeFileSync(join(repo, "m.ts"), "model\n".repeat(30));
    const first = layers();
    assert.equal(first.base, "origin/main", "before the feature branch exists, slice 1 is cut against the integration branch");
    run(repo, "add", "m.ts");
    run(repo, "commit", "-qm", "slice 1");
    run(repo, "push", "-q", "origin", "HEAD:refs/heads/feature/teams");
    run(repo, "fetch", "-q", "origin");
    run(repo, "switch", "-q", "--no-track", "-c", "feature/teams--service", "origin/feature/teams");
    writeFileSync(join(repo, "s.ts"), "y\n".repeat(20));
    const second = layers();
    assert.equal(second.base, "origin/feature/teams");
    assert.equal(second.baseSource, "feature-branch");
    assert.equal(second.totalLines, 20);
    const only = layers("--base-only");
    assert.equal(only.integration, "main");
  } finally {
    rmSync(remote, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});
