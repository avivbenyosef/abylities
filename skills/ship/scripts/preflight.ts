#!/usr/bin/env node
// Preflight for the ship skill. It reads the repo, gh and settings, and prints
// one JSON object of facts and problems. It never changes anything: no commit,
// no push, no fetch, no gh auth switch. It always prints JSON, also on errors.
//
// Usage: node preflight.ts [--repo <path>]

import { execFileSync } from "node:child_process";
import { closeSync, existsSync, lstatSync, openSync, readdirSync, readFileSync, readSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { planForBranch, readText, repoName } from "../../slice/scripts/plan.ts";
import { guessTier } from "./tier.ts";

interface BranchRule {
  repo: string;
  branch: string;
}

interface AccountRule {
  owner: string;
  account: string;
}

interface ShipSettings {
  integrationBranches: BranchRule[];
  ghAccounts: AccountRule[];
  prSizeCapLines: number;
  cutoffTime: string;
  stateDir: string;
  jira: "off" | "link" | "create";
  jiraKeyPattern: string;
  proof: "auto" | "off";
  voiceFile: string;
  bannedWords: string[];
  criticalPaths: string[];
  labels: boolean;
}

interface Problem {
  code: string;
  message: string;
}

export interface FileStat {
  path: string;
  lines: number;
  counted: boolean;
}

interface RunResult {
  ok: boolean;
  out: string;
  err: string;
}

const NIGHT_END = "06:00";
const RUN_TIMEOUT_MS = 30_000;
const RUN_MAX_BUFFER = 64 * 1024 * 1024;
const UNTRACKED_READ_LIMIT = 2 * 1024 * 1024;

const SIZE_EXCLUDES: RegExp[] = [
  /(^|\/)(package-lock\.json|bun\.lockb?|pnpm-lock\.yaml|yarn\.lock|go\.sum|Cargo\.lock|poetry\.lock|uv\.lock)$/,
  /\.snap$/,
  /\.min\.(js|css)$/,
  /(^|\/)(dist|build|vendor|__generated__|generated)\//,
  /\.(gen|generated|pb)\.[a-z]+$/,
  /_gen\.go$/,
];

const UI_FILES = /\.(tsx|jsx|vue|svelte|css|scss|html)$/;

const MAIN_BRANCHES = new Set(["main", "master"]);

export function isExcludedFromSize(path: string): boolean {
  return SIZE_EXCLUDES.some((pattern) => pattern.test(path));
}

export function isUiFile(path: string): boolean {
  return UI_FILES.test(path);
}

function minutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

// The night runs from cutoffTime to NIGHT_END and can cross midnight.
export function isAfterCutoff(now: { hours: number; minutes: number }, cutoffTime: string): boolean {
  const current = now.hours * 60 + now.minutes;
  const start = minutes(cutoffTime);
  const end = minutes(NIGHT_END);
  if (start <= end) return current >= start && current < end;
  return current >= start || current < end;
}

export function matchRepo(rule: string, slug: string): boolean {
  if (rule.includes("/")) return rule.toLowerCase() === slug.toLowerCase();
  return rule.toLowerCase() === slug.split("/")[1]?.toLowerCase();
}

// Accepts github.com URLs and SSH host aliases such as git@github-work:owner/repo.git.
export function parseRemote(remoteUrl: string): { slug: string; protocol: "https" | "ssh" } | null {
  const url = remoteUrl.trim();
  const https = url.match(/^https:\/\/(?:[^@/]+@)?github\.com\/([^/]+)\/([^/]+?)(\.git)?\/?$/);
  if (https) return { slug: `${https[1]}/${https[2]}`, protocol: "https" };
  const ssh = url.match(/^(?:ssh:\/\/)?git@([^:/]+)[:/]([^/]+)\/([^/]+?)(\.git)?$/);
  if (ssh && ssh[1].includes("github")) return { slug: `${ssh[2]}/${ssh[3]}`, protocol: "ssh" };
  return null;
}

// Parses `git diff --numstat -z --no-renames`: records are "added\tremoved\tpath\0".
export function parseNumstatZ(output: string): { path: string; lines: number }[] {
  return output
    .split("\0")
    .filter(Boolean)
    .map((record) => {
      const [added, removed, ...rest] = record.split("\t");
      const binary = added === "-" || removed === "-";
      return { path: rest.join("\t"), lines: binary ? 0 : Number(added) + Number(removed) };
    });
}

export function mostCommon(values: string[]): string | null {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let best: string | null = null;
  let bestCount = 0;
  for (const [value, count] of counts) {
    if (count <= bestCount) continue;
    best = value;
    bestCount = count;
  }
  return best;
}

// At least 3 of the recent subjects carry a key (or all of them, in a repo with fewer commits).
export function usesJira(keyed: number, total: number): boolean {
  if (total === 0) return false;
  return keyed >= Math.min(3, total);
}

export function detectLogStyle(subjects: string[]): "conventional" | "sentence" | "unknown" {
  if (subjects.length === 0) return "unknown";
  const conventional = subjects.filter((s) => /^[a-z]+(\([^)]+\))?!?: /.test(s)).length;
  return conventional * 2 >= subjects.length ? "conventional" : "sentence";
}

// A Jira key pattern from settings, bounded so XPROJ-12 does not match. Null if invalid.
export function jiraRegex(pattern: string): RegExp | null {
  try {
    return new RegExp(`(?<![A-Za-z0-9])(?:${pattern})(?![0-9])`);
  } catch {
    return null;
  }
}

// On macOS /usr/bin/git is an xcrun shim. In a sandbox that cannot write the
// xcrun cache the shim fails, so fall back to the real binary behind it.
const GIT_FALLBACKS = ["/Applications/Xcode.app/Contents/Developer/usr/bin/git", "/Library/Developer/CommandLineTools/usr/bin/git"];
let gitPath: string | null = null;

function gitBinary(): string {
  if (gitPath) return gitPath;
  gitPath = "git";
  for (const candidate of ["git", ...GIT_FALLBACKS]) {
    try {
      execFileSync(candidate, ["--version"], { stdio: "ignore", timeout: 10_000 });
      gitPath = candidate;
      break;
    } catch {
      // Try the next candidate.
    }
  }
  return gitPath;
}

function runFull(cmd: string, args: string[], cwd: string, env?: NodeJS.ProcessEnv): RunResult {
  try {
    const out = execFileSync(cmd === "git" ? gitBinary() : cmd, args, {
      cwd,
      env: { ...(env ?? process.env), GIT_TERMINAL_PROMPT: "0" },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: RUN_TIMEOUT_MS,
      maxBuffer: RUN_MAX_BUFFER,
    });
    return { ok: true, out: out.trim(), err: "" };
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string; message?: string };
    return { ok: false, out: (e.stdout ?? "").trim(), err: (e.stderr || e.message || "").trim() };
  }
}

export function run(cmd: string, args: string[], cwd: string, env?: NodeJS.ProcessEnv): string | null {
  const result = runFull(cmd, args, cwd, env);
  return result.ok ? result.out : null;
}

export function expandHome(path: string): string {
  return path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
}

function readSettings(repoRoot: string): { settings: ShipSettings | null; error: string | null } {
  const configScript = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "scripts", "config.ts");
  const result = runFull(process.execPath, [configScript, "read", "ship", "--project", repoRoot], repoRoot);
  if (!result.ok) return { settings: null, error: result.err || `${configScript} failed` };
  try {
    return { settings: JSON.parse(result.out) as ShipSettings, error: null };
  } catch {
    return { settings: null, error: `${configScript} printed invalid JSON` };
  }
}

export function tokenEnv(account: string, cwd: string): NodeJS.ProcessEnv | null {
  const token = run("gh", ["auth", "token", "--user", account], cwd);
  if (!token) return null;
  return { ...process.env, GH_TOKEN: token };
}

function loggedInAccounts(cwd: string): string[] {
  const raw = run("gh", ["auth", "status", "--json", "hosts"], cwd);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as { hosts?: Record<string, { login: string; state: string }[]> };
    return (parsed.hosts?.["github.com"] ?? []).filter((a) => a.state === "success").map((a) => a.login);
  } catch {
    return [];
  }
}

function canPush(slug: string, account: string, cwd: string): boolean {
  const env = tokenEnv(account, cwd);
  if (!env) return false;
  return run("gh", ["api", `repos/${slug}`, "--jq", ".permissions.push"], cwd, env) === "true";
}

export function pickAccount(slug: string, settings: Pick<ShipSettings, "ghAccounts">, cwd: string): { account: string | null; source: string } {
  const owner = slug.split("/")[0].toLowerCase();
  const accounts = loggedInAccounts(cwd);
  const rule = settings.ghAccounts.find((r) => r.owner.toLowerCase() === owner);
  if (rule) return { account: accounts.includes(rule.account) ? rule.account : null, source: "setting" };
  const found = accounts.find((account) => canPush(slug, account, cwd));
  return { account: found ?? null, source: found ? "push-permission" : "none" };
}

function pickBase(slug: string, settings: ShipSettings, account: string | null, cwd: string): { base: string | null; source: string } {
  const rule = settings.integrationBranches.find((r) => matchRepo(r.repo, slug));
  if (rule) return { base: rule.branch, source: "setting" };

  const env = account ? tokenEnv(account, cwd) : null;
  const recent = env
    ? run("gh", ["pr", "list", "--repo", slug, "--author", "@me", "--state", "merged", "--limit", "10", "--json", "baseRefName", "--jq", ".[].baseRefName"], cwd, env)
    : null;
  // Slice PRs of a big feature target its feature branch. They say nothing
  // about the integration branch, so they are left out of the guess.
  const fromRecent = recent ? mostCommon(recent.split("\n").filter((b) => b && !parseFeatureBranch(b))) : null;
  if (fromRecent) return { base: fromRecent, source: "recent-prs" };

  const head = run("git", ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], cwd);
  if (head) return { base: head.replace(/^origin\//, ""), source: "default-branch" };
  return { base: null, source: "none" };
}

// A big feature lives on `feature/<slug>`. Each slice of it lives on
// `feature/<slug>--<slice>`, and its PR targets the feature branch. The link is
// in the name, so it works the same in every clone.
export function parseFeatureBranch(branch: string): { feature: string; slice: string | null } | null {
  const m = branch.match(/^(feature\/[^\s/]+?)(?:--([^\s/]+))?$/);
  if (!m || m[1].endsWith("-")) return null;
  return { feature: m[1], slice: m[2] ?? null };
}

// The base, in this order: the --base flag, the feature branch of a slice
// branch, the branch's gh-merge-base git config (the key `gh pr create` also
// reads), the open PR that this branch stacks on, then the integration branch.
export function chooseBase(
  flag: string | null,
  branch: string | null,
  configBase: string | null,
  integration: { base: string | null; source: string },
  stackParent: { branch: string } | null = null,
): { base: string | null; source: string } {
  if (flag) return { base: flag, source: "flag" };
  const feature = branch ? parseFeatureBranch(branch) : null;
  if (feature?.slice) return { base: feature.feature, source: "feature-branch" };
  if (configBase) return { base: configBase, source: "branch-config" };
  if (stackParent) return { base: stackParent.branch, source: "stack-parent" };
  return integration;
}

export interface OpenPr {
  number: number;
  head: string;
  base: string;
}

export interface StackCandidate {
  number: number;
  branch: string;
  base: string;
  // HEAD contains the current tip of this PR's branch. False when the parent
  // got new commits after this branch was cut.
  contained: boolean;
  // Commits that HEAD and this PR's branch share and the integration branch does not have.
  shared: number;
}

// The stack parent is the nearest open PR below this branch: the one that shares
// the most commits with HEAD beyond the integration branch. A contained one wins a tie.
export function pickStackParent(candidates: StackCandidate[]): StackCandidate | null {
  const below = candidates.filter((c) => c.shared > 0);
  below.sort((a, b) => b.shared - a.shared || Number(b.contained) - Number(a.contained) || b.number - a.number);
  return below[0] ?? null;
}

// The open PRs from the bottom of the stack up to `top`, found by following each
// PR's base to the open PR whose branch it is. `bottomBase` is where the stack lands.
export function stackChain(prs: OpenPr[], top: OpenPr): { chain: number[]; bottomBase: string } {
  const byHead = new Map(prs.map((pr) => [pr.head, pr]));
  const chain = [top.number];
  let base = top.base;
  for (let pr = byHead.get(base); pr && !chain.includes(pr.number); pr = byHead.get(base)) {
    chain.unshift(pr.number);
    base = pr.base;
  }
  return { chain, bottomBase: base };
}

// GitHub's native stacks need the gh-stack extension. Without it, a stacked PR is
// a plain chain of PRs.
export function hasGhStack(extensionList: string): boolean {
  return /(^|\s)github\/gh-stack(\s|$)/m.test(extensionList);
}

// The user's open PRs in this repo. PRs from forks are left out: their branch
// names say nothing about the branches on origin.
function openPrs(slug: string, cwd: string, env: NodeJS.ProcessEnv): OpenPr[] | null {
  const raw = run("gh", ["pr", "list", "--repo", slug, "--author", "@me", "--state", "open", "--limit", "50", "--json", "number,headRefName,baseRefName,isCrossRepository"], cwd, env);
  try {
    const prs = raw ? (JSON.parse(raw) as { number: number; headRefName: string; baseRefName: string; isCrossRepository: boolean }[]) : [];
    return prs.filter((pr) => !pr.isCrossRepository).map((pr) => ({ number: pr.number, head: pr.headRefName, base: pr.baseRefName }));
  } catch {
    return null;
  }
}

// Reads only local refs: it fetches nothing. A parent branch that is not fetched is not found.
export function detectStackParent(prs: OpenPr[], branch: string, integration: string, cwd: string): { parent: StackCandidate | null; ambiguous: number[] } {
  const integrationRef = `refs/remotes/origin/${integration}`;
  const found = prs
    .filter((pr) => pr.head !== branch && pr.head !== integration)
    .flatMap((pr) => {
      const ref = `refs/remotes/origin/${pr.head}`;
      const mergeBase = run("git", ["merge-base", "HEAD", ref], cwd);
      if (!mergeBase) return [];
      const shared = Number(run("git", ["rev-list", "--count", `${integrationRef}..${mergeBase}`], cwd) ?? "0");
      const contained = run("git", ["merge-base", "--is-ancestor", ref, "HEAD"], cwd) !== null;
      return [{ number: pr.number, branch: pr.head, base: pr.base, contained, shared, ref, mergeBase }];
    });
  const parent = pickStackParent(found);
  if (!parent) return { parent: null, ambiguous: [] };
  // Every other PR below HEAD must sit under the parent. Two side-by-side PRs
  // (a branch that merged both) do not make a stack.
  const top = found.find((c) => c.number === parent.number)!;
  const beside = found.filter((c) => c.shared > 0 && c.number !== top.number && run("git", ["merge-base", "--is-ancestor", c.mergeBase, top.ref], cwd) === null);
  if (beside.length > 0) return { parent: null, ambiguous: [top.number, ...beside.map((c) => c.number)] };
  return { parent, ambiguous: [] };
}

function countUntracked(path: string, cwd: string): FileStat {
  const full = join(cwd, path);
  try {
    const stat = lstatSync(full);
    if (!stat.isFile()) return { path, lines: 0, counted: false };
    const fd = openSync(full, "r");
    const buffer = Buffer.alloc(Math.min(stat.size, UNTRACKED_READ_LIMIT));
    readSync(fd, buffer, 0, buffer.length, 0);
    closeSync(fd);
    if (buffer.includes(0)) return { path, lines: 0, counted: false };
    const text = buffer.toString("utf8");
    const readLines = text.split("\n").length - (text.endsWith("\n") || text.length === 0 ? 1 : 0);
    // A file over the read limit gets an estimate from the bytes per line read so far.
    const lines = stat.size > buffer.length ? Math.ceil((readLines / Math.max(buffer.length, 1)) * stat.size) : readLines;
    return { path, lines, counted: !isExcludedFromSize(path) };
  } catch {
    return { path, lines: 0, counted: false };
  }
}

export function diffStats(mergeBase: string, cwd: string): FileStat[] {
  const numstat = run("git", ["-c", "core.quotepath=off", "diff", "--numstat", "-z", "--no-renames", mergeBase], cwd) ?? "";
  const stats: FileStat[] = parseNumstatZ(numstat).map(({ path, lines }) => ({ path, lines, counted: !isExcludedFromSize(path) }));
  const untracked = run("git", ["-c", "core.quotepath=off", "ls-files", "-z", "--others", "--exclude-standard"], cwd) ?? "";
  for (const path of untracked.split("\0").filter(Boolean)) stats.push(countUntracked(path, cwd));
  return stats;
}

// The slice of a plan that was started on this branch ("next slice"), so ship
// can tick it after the PR opens. Plans live in <stateDir>/plans/<repo-name>/.
export function startedSlice(stateDir: string, repoRoot: string, branch: string | null) {
  const commonDir = run("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], repoRoot);
  const dir = join(expandHome(stateDir), "plans", repoName(repoRoot, commonDir));
  let names: string[] = [];
  try {
    names = readdirSync(dir).filter((f) => f.endsWith(".md")).sort();
  } catch {
    return null;
  }
  const found = planForBranch(names.map((f) => ({ file: join(dir, f), md: readText(join(dir, f)) })), branch);
  return found && { plan: found.file, n: found.row.n, title: found.row.title, est: found.row.est, startedAt: found.row.startedAt };
}

// A missing file means no session. A stopped session blocks shipping until its
// pausedUntil time (the next morning). A file that cannot be read, or a pause
// with no valid end time, counts as paused (fail safe).
export function sessionState(stateDir: string, now = new Date()): { state: "running" | "paused" | "unreadable"; until: string | null } {
  const file = join(expandHome(stateDir), "session.json");
  if (!existsSync(file)) return { state: "running", until: null };
  try {
    const session = JSON.parse(readFileSync(file, "utf8")) as { paused?: boolean; pausedUntil?: string | null };
    if (session.paused !== true) return { state: "running", until: null };
    const until = session.pausedUntil ? new Date(session.pausedUntil) : null;
    if (until && !Number.isNaN(until.getTime()) && now >= until) return { state: "running", until: null };
    return { state: "paused", until: until && !Number.isNaN(until.getTime()) ? session.pausedUntil! : null };
  } catch {
    return { state: "unreadable", until: null };
  }
}

function print(value: object): void {
  console.log(JSON.stringify(value, null, 2));
}

function main(): void {
  const repoFlag = process.argv.indexOf("--repo");
  const start = repoFlag > -1 ? resolve(process.argv[repoFlag + 1]) : process.cwd();
  const problems: Problem[] = [];
  const warnings: Problem[] = [];

  const repoRoot = run("git", ["rev-parse", "--show-toplevel"], start);
  if (!repoRoot) {
    print({ ok: false, problems: [{ code: "not-a-repo", message: `${start} is not inside a git repo.` }] });
    return;
  }

  const { settings, error: settingsError } = readSettings(repoRoot);
  if (!settings) {
    print({ ok: false, repoRoot, problems: [{ code: "bad-settings", message: `Could not read settings: ${settingsError}` }] });
    return;
  }

  const branch = run("git", ["branch", "--show-current"], repoRoot) || null;
  if (!branch) problems.push({ code: "detached-head", message: "HEAD is detached. Switch to a branch first." });

  const remoteUrl = run("git", ["remote", "get-url", "origin"], repoRoot);
  const remote = remoteUrl ? parseRemote(remoteUrl) : null;
  const slug = remote?.slug ?? null;
  if (!remote) problems.push({ code: "no-github-origin", message: `origin is missing or is not a GitHub URL (${remoteUrl ?? "none"}).` });
  if (remote?.protocol === "ssh") {
    warnings.push({ code: "ssh-remote", message: "origin uses SSH. git push uses your SSH key for this host, not ghEnv." });
  }

  const { account, source: accountSource } = slug ? pickAccount(slug, settings, repoRoot) : { account: null, source: "none" };
  if (slug && !account) {
    const why = accountSource === "setting" ? "The account in ghAccounts is not logged in to gh." : `No logged-in gh account can push to ${slug}.`;
    problems.push({ code: "no-account", message: why });
  }

  const integration = slug ? pickBase(slug, settings, account, repoRoot) : { base: null, source: "none" };
  const baseFlag = process.argv.indexOf("--base");
  const configBase = branch ? run("git", ["config", "--get", `branch.${branch}.gh-merge-base`], repoRoot) || null : null;
  const flagBase = baseFlag > -1 ? (process.argv[baseFlag + 1] ?? null) : null;
  const feature = branch ? parseFeatureBranch(branch) : null;
  const accountEnv = account ? (tokenEnv(account, repoRoot) ?? undefined) : undefined;
  // Slice branches of a big feature already stack on their feature branch.
  const prs = !feature && slug && branch && integration.base && accountEnv ? openPrs(slug, repoRoot, accountEnv) : null;
  const detected = prs && !flagBase && !configBase && branch && integration.base ? detectStackParent(prs, branch, integration.base, repoRoot) : null;
  if (detected && detected.ambiguous.length > 0) {
    warnings.push({
      code: "stack-ambiguous",
      message: `This branch sits on more than one open PR (${detected.ambiguous.map((n) => `#${n}`).join(", ")}), and they do not stack on each other. The PR goes to ${integration.base}. To stack it, run preflight with --base <branch of one of them>.`,
    });
  }
  const { base, source: baseSource } = chooseBase(flagBase, branch, configBase, integration, detected?.parent ?? null);
  // The base is the branch of an open PR, found or named: this PR stacks on it.
  const parentPr = prs && base && base !== integration.base ? (prs.find((pr) => pr.head === base) ?? null) : null;
  const stackParent = parentPr
    ? {
        number: parentPr.number,
        branch: parentPr.head,
        base: parentPr.base,
        moved: run("git", ["merge-base", "--is-ancestor", `refs/remotes/origin/${parentPr.head}`, "HEAD"], repoRoot) === null,
        ...stackChain(prs ?? [], parentPr),
      }
    : null;
  if (stackParent?.moved) {
    warnings.push({
      code: "stack-parent-moved",
      message: `#${stackParent.number} (${stackParent.branch}) has commits that this branch does not have. Rebase onto origin/${stackParent.branch} before you ship, or the PR into it may conflict.`,
    });
  }
  if (stackParent && slug && accountEnv) {
    // A plain chain moves to the integration branch only when the parent's branch is deleted.
    const autoDelete = run("gh", ["api", `repos/${slug}`, "--jq", ".delete_branch_on_merge"], repoRoot, accountEnv);
    if (autoDelete !== "true") {
      warnings.push({
        code: "no-auto-retarget",
        message: `This PR stacks on #${stackParent.number}. When #${stackParent.number} merges, GitHub moves this PR to ${stackParent.base} only if ${stackParent.branch} is deleted. Merge #${stackParent.number} with gh pr merge --delete-branch, or turn on "Automatically delete head branches" in the repo settings.`,
      });
    }
  }
  const featureBranch = feature?.feature ?? null;
  // On the feature branch itself, ship opens only the final PR, and only with --final.
  const onFeatureBranch = feature !== null && feature.slice === null;
  const final = process.argv.includes("--final");
  if (onFeatureBranch && !final) {
    problems.push({
      code: "on-feature-branch",
      message: `${branch} is a feature branch. Slices go on their own branch: run git switch -c ${branch}--<short-slug> (your changes come along), then run preflight again. For the final PR of the feature, run preflight with --final.`,
    });
  }
  if (final && !onFeatureBranch) {
    problems.push({ code: "not-a-feature-branch", message: `--final works only on a feature branch (feature/<slug>). This branch is ${branch ?? "detached"}.` });
  }
  const baseExists = base ? run("git", ["ls-remote", "--exit-code", "--heads", "origin", base], repoRoot, accountEnv) !== null : false;
  if (base && !baseExists && baseSource === "feature-branch") {
    // The feature branch always starts from the integration branch on origin,
    // never from local commits, so no code reaches it without a PR.
    problems.push({
      code: "feature-branch-missing",
      message: integration.base
        ? `The feature branch ${base} is not on origin yet. Run: <ghEnv> git fetch origin ${integration.base}. Then run: <ghEnv> git push origin refs/remotes/origin/${integration.base}:refs/heads/${base}. Then run: <ghEnv> git fetch origin ${base}. Then run preflight again.`
        : `The feature branch ${base} is not on origin, and the integration branch is unknown.`,
    });
  } else if (base && !baseExists) {
    problems.push({ code: "base-missing", message: `Branch ${base} does not exist on origin.` });
  }
  if (final && onFeatureBranch && branch) {
    const tracked = run("git", ["status", "--porcelain", "--untracked-files=no"], repoRoot) ?? "";
    if (tracked) problems.push({ code: "final-dirty", message: `${branch} has uncommitted changes. Move them to a slice branch first: git switch -c ${branch}--<short-slug>.` });
    const ahead = run("git", ["rev-list", "--count", `refs/remotes/origin/${branch}..HEAD`], repoRoot);
    if (ahead === null) problems.push({ code: "final-not-pushed", message: `origin/${branch} is not fetched. Run: <ghEnv> git fetch origin ${branch}. Then run preflight again.` });
    else if (ahead !== "0") problems.push({ code: "final-unreviewed", message: `${branch} has ${ahead} local commits that are not on origin/${branch}. Ship them as a slice PR first, or remove them.` });
    const open = slug && accountEnv
      ? run("gh", ["pr", "list", "--repo", slug, "--base", branch, "--state", "open", "--limit", "100", "--json", "number", "--jq", ".[].number"], repoRoot, accountEnv)
      : null;
    if (open === null) problems.push({ code: "final-unchecked", message: `Could not list the open PRs into ${branch}.` });
    else if (open) problems.push({ code: "feature-not-done", message: `Slice PRs into ${branch} are still open: ${open.split("\n").map((n) => `#${n}`).join(", ")}. Merge or close them first.` });
  }
  if (slug && !base) problems.push({ code: "no-base", message: "Could not find the integration branch." });

  const mergeBase = base && baseExists ? run("git", ["merge-base", "HEAD", `origin/${base}`], repoRoot) : null;
  if (base && baseExists && !mergeBase) {
    problems.push({ code: "no-merge-base", message: `origin/${base} is not fetched. Run: <ghEnv> git fetch origin ${base}. Then run preflight again.` });
  }

  const files = diffStats(mergeBase ?? "HEAD", repoRoot);
  const lines = files.filter((f) => f.counted).reduce((sum, f) => sum + f.lines, 0);
  const tier = guessTier(files, settings.criticalPaths ?? []);
  if (files.length === 0 && mergeBase) problems.push({ code: "no-changes", message: "There is nothing to ship." });
  // The final PR of a feature branch is big on purpose: its slices were already
  // reviewed as PRs into the feature branch.
  const finalBlocked = problems.some((p) => p.code.startsWith("final-") || p.code === "feature-not-done");
  const featureMerge = final && onFeatureBranch && !finalBlocked;
  if (lines > settings.prSizeCapLines && featureMerge) {
    warnings.push({ code: "feature-merge", message: `${lines} lines, over the limit of ${settings.prSizeCapLines}. This is the final PR of ${branch}; its slices were reviewed as PRs into it.` });
  } else if (lines > settings.prSizeCapLines && !(onFeatureBranch && !final)) {
    problems.push({ code: "too-big", message: `${lines} lines changed. The limit is ${settings.prSizeCapLines}. Run /slice to cut it into PRs under the limit.` });
  }

  const now = new Date();
  const afterCutoff = isAfterCutoff({ hours: now.getHours(), minutes: now.getMinutes() }, settings.cutoffTime);
  // A stacked PR reaches the integration branch when its parent merges, so the
  // cutoff applies as if it went there.
  const cutoffBase = stackParent ? integration.base : base;
  if (afterCutoff && cutoffBase && MAIN_BRANCHES.has(cutoffBase) && !(onFeatureBranch && !final)) {
    problems.push({ code: "cutoff", message: `It is after ${settings.cutoffTime}. No PR opens to ${cutoffBase} until ${NIGHT_END}.` });
  }

  const session = sessionState(settings.stateDir, now);
  if (session.state === "paused") {
    const until = session.until ? ` until ${new Date(session.until).toTimeString().slice(0, 5)}` : "";
    problems.push({ code: "session-paused", message: `The session is stopped${until}. Run /abylities:session start to start a new one.` });
  }
  if (session.state === "unreadable") problems.push({ code: "session-unreadable", message: `${join(expandHome(settings.stateDir), "session.json")} cannot be read, so the session counts as stopped. Run /abylities:session start to replace it.` });

  const logRef = mergeBase ? `origin/${base}` : "HEAD";
  const subjects = (run("git", ["log", "--format=%s", "-20", logRef], repoRoot) ?? "").split("\n").filter(Boolean);

  // Jira applies only in repos whose history already carries keys. This keeps
  // tickets out of repos that have no Jira project.
  const pattern = jiraRegex(settings.jiraKeyPattern);
  if (!pattern) problems.push({ code: "bad-jira-pattern", message: `ship.jiraKeyPattern is not a valid regular expression: ${settings.jiraKeyPattern}` });
  const subjectKeys = pattern ? subjects.map((s) => s.match(pattern)?.[0]).filter((k): k is string => k !== undefined) : [];
  const repoUsesJira = usesJira(subjectKeys.length, subjects.length);
  const jiraProject = mostCommon(subjectKeys.map((k) => k.replace(/-\d+$/, "")));
  const jira = repoUsesJira ? settings.jira : "off";
  const jiraKey = (pattern && branch?.match(pattern)?.[0]) || null;
  if (jira !== "off" && !jiraKey) {
    warnings.push({ code: "no-jira-key", message: `The branch name has no key that matches ${settings.jiraKeyPattern}.` });
  }

  print({
    ok: problems.length === 0,
    repo: slug,
    repoRoot,
    remoteProtocol: remote?.protocol ?? null,
    branch,
    onBase: branch !== null && branch === base,
    base,
    baseSource,
    integrationBase: integration.base,
    featureBranch,
    featureMerge,
    stackParent,
    slice: startedSlice(settings.stateDir, repoRoot, branch),
    ghStack: stackParent ? hasGhStack(run("gh", ["extension", "list"], repoRoot) ?? "") : false,
    account,
    accountSource,
    ghEnv: account ? `GH_TOKEN="$(gh auth token --user ${account})"` : null,
    lines,
    cap: settings.prSizeCapLines,
    files,
    uiFiles: files.map((f) => f.path).filter(isUiFile),
    tier: tier.tier,
    tierLabel: tier.label,
    tierReasons: tier.reasons,
    labels: settings.labels ?? true,
    jira,
    repoUsesJira,
    jiraKey,
    jiraProject: repoUsesJira ? jiraProject : null,
    proof: settings.proof,
    voiceFile: settings.voiceFile ? expandHome(settings.voiceFile) : null,
    bannedWords: settings.bannedWords,
    logStyle: detectLogStyle(subjects),
    recentSubjects: subjects,
    afterCutoff,
    problems,
    warnings,
  });
}

if (import.meta.main) main();
