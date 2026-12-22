// Tests for the ship scripts. Run: node --test skills/ship/scripts/

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";
import { chooseBase, detectStackParent, startedSlice, hasGhStack, pickStackParent, stackChain, detectLogStyle, parseFeatureBranch, isAfterCutoff, usesJira, isExcludedFromSize, jiraRegex, matchRepo, mostCommon, parseNumstatZ, parseRemote } from "./preflight.ts";
import { lint, type LintInput } from "./voice-lint.ts";

const GOOD_BODY = `The drawer's fingerprint turns red when its evidence fails, and Retry appears below it.

### How to review

Start with \`drawer.tsx\`, then the loader.

### Tested

- \`bun test src/pages/investigation\`: 276 pass, 0 fail.

### Not verified

- Offline before the first drawer opens.
`;

function pr(overrides: Partial<LintInput>): LintInput {
  return { kind: "pr", title: "fix(drawer): turn the fingerprint red on failure (PROJ-1)", body: GOOD_BODY, jiraKey: "PROJ-1", style: "conventional", ...overrides };
}

function rules(input: LintInput): string[] {
  return lint(input).filter((f) => f.level === "error").map((f) => f.rule);
}

test("cutoff window", () => {
  const cases: [number, number, string, boolean][] = [
    [0, 29, "00:30", false],
    [0, 30, "00:30", true],
    [3, 0, "00:30", true],
    [6, 0, "00:30", false],
    [23, 30, "23:00", true],
    [5, 59, "23:00", true],
    [12, 0, "23:00", false],
  ];
  for (const [hours, minutes, cutoff, expected] of cases) {
    assert.equal(isAfterCutoff({ hours, minutes }, cutoff), expected, `${hours}:${minutes} with cutoff ${cutoff}`);
  }
});

test("size excludes lockfiles and generated files only", () => {
  const cases: [string, boolean][] = [
    ["bun.lock", true],
    ["web/package-lock.json", true],
    ["go.sum", true],
    ["src/__snapshots__/a.test.ts.snap", true],
    ["api/gen/user.pb.go", true],
    ["dist/index.js", true],
    ["src/routes/build.ts", false],
    ["src/service/user.ts", false],
  ];
  for (const [path, expected] of cases) assert.equal(isExcludedFromSize(path), expected, path);
});

test("repo slugs and rules", () => {
  assert.deepEqual(parseRemote("https://github.com/acme/web.git"), { slug: "acme/web", protocol: "https" });
  assert.deepEqual(parseRemote("git@github.com:avivbenyosef/abylities.git"), { slug: "avivbenyosef/abylities", protocol: "ssh" });
  assert.deepEqual(parseRemote("git@github-work:acme/web.git"), { slug: "acme/web", protocol: "ssh" });
  assert.equal(parseRemote("https://gitlab.com/a/b.git"), null);
  assert.equal(matchRepo("web", "acme/web"), true);
  assert.equal(matchRepo("acme/web", "acme/web"), true);
  assert.equal(matchRepo("web", "acme/web-api"), false);
});

test("most common base and log style", () => {
  assert.equal(mostCommon(["develop", "main", "develop"]), "develop");
  assert.equal(mostCommon([]), null);
  assert.equal(detectLogStyle(["feat(ui): add x", "fix(api): y", "Add z"]), "conventional");
  assert.equal(detectLogStyle(["Add project merge skill", "Start from scratch"]), "sentence");
});

test("voice lint passes a good PR", () => {
  assert.deepEqual(rules(pr({})), []);
});

test("voice lint catches each tell", () => {
  const cases: [string, Partial<LintInput>, string][] = [
    ["em dash in body", { body: GOOD_BODY.replace("and Retry", "— Retry") }, "em-dash"],
    ["This PR opener", { body: `This PR adds a red fingerprint.\n\n${GOOD_BODY}` }, "this-pr-opener"],
    ["heading first", { body: `### Summary\n\n${GOOD_BODY}` }, "heading-first"],
    ["empty heading", { body: `${GOOD_BODY}\n### Post-merge steps\n` }, "empty-heading"],
    ["Done in sha", { body: `${GOOD_BODY}\nDone in \`abc1234\`.` }, "done-in-sha"],
    ["no Tested", { body: GOOD_BODY.replace("### Tested", "### Checks") }, "tested-section"],
    ["no Not verified", { body: GOOD_BODY.replace("### Not verified", "### Gaps") }, "not-verified-section"],
    ["banned word", { body: GOOD_BODY.replace("Retry appears", "the verdict shows"), bannedWords: ["verdict"] }, "banned-word"],
    ["uppercase title", { title: "Fix(drawer): Turn it red (PROJ-1)" }, "title-style"],
    ["missing jira key", { title: "fix(drawer): turn the fingerprint red" }, "jira-key"],
  ];
  for (const [name, overrides, rule] of cases) assert.ok(rules(pr(overrides)).includes(rule), name);
});

test("sentence-style repos accept sentence titles", () => {
  assert.deepEqual(rules({ kind: "commit", title: "Add ship skill", body: "", jiraKey: null, style: "sentence" }), []);
});

test("numstat -z keeps odd paths and marks binaries", () => {
  const out = "3\t1\tsrc/caf\u00e9.tsx\0-\t-\tlogo.png\0" + "2\t0\tdir with space/a.ts\0";
  assert.deepEqual(parseNumstatZ(out), [
    { path: "src/caf\u00e9.tsx", lines: 4 },
    { path: "logo.png", lines: 0 },
    { path: "dir with space/a.ts", lines: 2 },
  ]);
});

test("jira pattern is bounded and safe", () => {
  const re = jiraRegex("PROJ-\\d+");
  assert.ok(re);
  assert.equal("feat/PROJ-102-list".match(re)?.[0], "PROJ-102");
  assert.equal(re.test("XPROJ-12"), false);
  assert.equal(jiraRegex("PROJ-("), null);
});

test("voice lint ignores code blocks and inline code", () => {
  const fence = "```";
  const body = `${GOOD_BODY}\n${fence}bash\n# install\n# run \u2014 now\n${fence}\n\nUse \`a \u2014 b\` as the separator.\n`;
  assert.deepEqual(rules(pr({ body })), []);
});

test("scopes with underscores and commas pass", () => {
  assert.deepEqual(rules(pr({ title: "fix(ui_kit,api): keep focus on retry (PROJ-1)" })), []);
});

test("no banned words by default", () => {
  assert.deepEqual(rules(pr({ body: GOOD_BODY.replace("Retry appears", "the verdict shows") })), []);
});

test("a repo uses Jira only when several subjects carry keys", () => {
  assert.equal(usesJira(0, 20), false);
  assert.equal(usesJira(1, 20), false);
  assert.equal(usesJira(3, 20), true);
  assert.equal(usesJira(2, 2), true);
  assert.equal(usesJira(0, 0), false);
});

test("feature and slice branch names", () => {
  assert.deepEqual(parseFeatureBranch("feature/teams"), { feature: "feature/teams", slice: null });
  assert.deepEqual(parseFeatureBranch("feature/CYVD-12-teams--model"), { feature: "feature/CYVD-12-teams", slice: "model" });
  assert.deepEqual(parseFeatureBranch("feature/a--b--c"), { feature: "feature/a", slice: "b--c" });
  assert.equal(parseFeatureBranch("feat/teams--model"), null);
  assert.equal(parseFeatureBranch("fix--typo"), null);
  assert.equal(parseFeatureBranch("feature/x/y"), null);
  assert.equal(parseFeatureBranch("feature/---model"), null);
});

test("base order: flag, then the feature branch of a slice, then gh-merge-base, then the integration branch", () => {
  const integration = { base: "develop", source: "setting" };
  assert.deepEqual(chooseBase("hotfix", "feature/teams--model", "x", integration), { base: "hotfix", source: "flag" });
  assert.deepEqual(chooseBase(null, "feature/teams--model", "x", integration), { base: "feature/teams", source: "feature-branch" });
  assert.deepEqual(chooseBase(null, "fix/typo", "release", integration), { base: "release", source: "branch-config" });
  assert.deepEqual(chooseBase(null, "feature/teams", null, integration), integration);
  assert.deepEqual(chooseBase(null, null, null, integration), integration);
});

test("a stack parent comes after gh-merge-base and before the integration branch", () => {
  const integration = { base: "main", source: "recent-prs" };
  const parent = { branch: "ship-tier-labels" };
  assert.deepEqual(chooseBase(null, "ship-stack-parent", null, integration, parent), { base: "ship-tier-labels", source: "stack-parent" });
  assert.deepEqual(chooseBase("hotfix", "ship-stack-parent", null, integration, parent), { base: "hotfix", source: "flag" });
  assert.deepEqual(chooseBase(null, "ship-stack-parent", "release", integration, parent), { base: "release", source: "branch-config" });
  assert.deepEqual(chooseBase(null, "feature/teams--model", null, integration, parent), { base: "feature/teams", source: "feature-branch" });
  assert.deepEqual(chooseBase(null, "ship-stack-parent", null, integration, null), integration);
});

test("the stack parent is the nearest open PR below the branch that is not merged yet", () => {
  const c = (number: number, branch: string, contained: boolean, shared: number) => ({ number, branch, base: "main", contained, shared });
  assert.equal(pickStackParent([]), null);
  // Shares nothing beyond the integration branch (merged, or unrelated): not a parent.
  assert.equal(pickStackParent([c(1, "a", false, 0), c(2, "b", true, 0)]), null);
  // A stack of two below this branch: the nearer one shares more commits.
  assert.equal(pickStackParent([c(12, "slice-2", true, 3), c(13, "slice-3", true, 5), c(9, "other", false, 0)])?.number, 13);
  // The parent got a review fix after this branch was cut: still the parent, marked as moved.
  const moved = pickStackParent([c(12, "slice-2", false, 3)]);
  assert.equal(moved?.number, 12);
  assert.equal(moved?.contained, false);
});

test("the stack chain follows each base down to the integration branch", () => {
  const prs = [
    { number: 12, head: "slice-2", base: "main" },
    { number: 13, head: "slice-3", base: "slice-2" },
    { number: 20, head: "other", base: "main" },
  ];
  assert.deepEqual(stackChain(prs, prs[1]), { chain: [12, 13], bottomBase: "main" });
  assert.deepEqual(stackChain(prs, prs[0]), { chain: [12], bottomBase: "main" });
  // A loop of bases stops instead of running forever.
  const loop = [{ number: 1, head: "a", base: "b" }, { number: 2, head: "b", base: "a" }];
  assert.deepEqual(stackChain(loop, loop[0]).chain, [2, 1]);
});

test("gh stack counts only when the github/gh-stack extension is installed", () => {
  assert.equal(hasGhStack("gh stack\tgithub/gh-stack\tv0.3.1\ngh dash\tdlvhdr/gh-dash\tv4.0.0"), true);
  assert.equal(hasGhStack("gh dash\tdlvhdr/gh-dash\tv4.0.0"), false);
  assert.equal(hasGhStack("gh stack\tsomeone/gh-stack-fork\tv1"), false);
  assert.equal(hasGhStack(""), false);
});

test("stack detection on real git: a moved parent still counts, side-by-side PRs do not stack", () => {
  const dir = mkdtempSync(join(tmpdir(), "ship-stack-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  const commit = (msg: string) => git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", msg);
  // Pretend origin/<branch> refs, the way a fetch leaves them.
  const publish = (branch: string) => git("update-ref", `refs/remotes/origin/${branch}`, branch);
  try {
    git("init", "-q", "-b", "main");
    commit("base");
    publish("main");
    git("switch", "-q", "-c", "parent");
    commit("p1");
    publish("parent");
    git("switch", "-q", "-c", "child");
    commit("c1");
    const prs = [{ number: 12, head: "parent", base: "main" }];
    assert.equal(detectStackParent(prs, "child", "main", dir).parent?.contained, true);
    // The parent gets a review fix after the child was cut.
    git("switch", "-q", "parent");
    commit("p2");
    publish("parent");
    git("switch", "-q", "child");
    const moved = detectStackParent(prs, "child", "main", dir).parent;
    assert.equal(moved?.number, 12);
    assert.equal(moved?.contained, false);
    // A branch that merged two side-by-side PRs is not a stack.
    git("switch", "-q", "-c", "side", "main");
    commit("s1");
    publish("side");
    git("switch", "-q", "-c", "combo", "child");
    git("-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-edit", "side");
    const both = detectStackParent([...prs, { number: 20, head: "side", base: "main" }], "combo", "main", dir);
    assert.equal(both.parent, null);
    assert.deepEqual(both.ambiguous.sort(), [12, 20]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ship finds the plan slice started on this branch", () => {
  const repo = mkdtempSync(join(tmpdir(), "ship-slice-"));
  const state = mkdtempSync(join(tmpdir(), "ship-state-"));
  try {
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
    assert.equal(startedSlice(state, repo, "loop-2"), null, "no plans folder");
    const dir = join(state, "plans", basename(repo));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "2026-12-22-loop.md"), "## Progress\n- [x] 1. a · est 5 · actual 3 · #7\n- [~] 2. b · est 4 · started 2026-12-22 09:00 · branch loop-2\n");
    assert.deepEqual(startedSlice(state, repo, "loop-2"), { plan: join(dir, "2026-12-22-loop.md"), n: 2, title: "b", est: 4, startedAt: "2026-12-22 09:00" });
    assert.equal(startedSlice(state, repo, "main"), null);
    assert.equal(startedSlice(state, repo, null), null);
  } finally {
    [repo, state].forEach((d) => rmSync(d, { recursive: true, force: true }));
  }
});
