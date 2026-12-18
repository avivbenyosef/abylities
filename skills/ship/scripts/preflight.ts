#!/usr/bin/env node
// Preflight for the ship skill. It reads the repo, gh and settings, and prints
// one JSON object of facts and problems. It never changes anything: no commit,
// no push, no fetch, no gh auth switch. It always prints JSON, also on errors.
//
// Usage: node preflight.ts [--repo <path>]

import { execFileSync } from "node:child_process";
import { closeSync, existsSync, lstatSync, openSync, readFileSync, readSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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
}

interface Problem {
  code: string;
  message: string;
}

interface FileStat {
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

function runFull(cmd: string, args: string[], cwd: string, env?: NodeJS.ProcessEnv): RunResult {
  try {
    const out = execFileSync(cmd, args, {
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

function run(cmd: string, args: string[], cwd: string, env?: NodeJS.ProcessEnv): string | null {
  const result = runFull(cmd, args, cwd, env);
  return result.ok ? result.out : null;
}

function expandHome(path: string): string {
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

function tokenEnv(account: string, cwd: string): NodeJS.ProcessEnv | null {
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

function pickAccount(slug: string, settings: ShipSettings, cwd: string): { account: string | null; source: string } {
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
  const fromRecent = recent ? mostCommon(recent.split("\n").filter(Boolean)) : null;
  if (fromRecent) return { base: fromRecent, source: "recent-prs" };

  const head = run("git", ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], cwd);
  if (head) return { base: head.replace(/^origin\//, ""), source: "default-branch" };
  return { base: null, source: "none" };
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
    const lines = buffer.toString("utf8").split("\n").length;
    return { path, lines, counted: !isExcludedFromSize(path) };
  } catch {
    return { path, lines: 0, counted: false };
  }
}

function diffStats(mergeBase: string, cwd: string): FileStat[] {
  const numstat = run("git", ["-c", "core.quotepath=off", "diff", "--numstat", "-z", "--no-renames", mergeBase], cwd) ?? "";
  const stats: FileStat[] = parseNumstatZ(numstat).map(({ path, lines }) => ({ path, lines, counted: !isExcludedFromSize(path) }));
  const untracked = run("git", ["-c", "core.quotepath=off", "ls-files", "-z", "--others", "--exclude-standard"], cwd) ?? "";
  for (const path of untracked.split("\0").filter(Boolean)) stats.push(countUntracked(path, cwd));
  return stats;
}

// A missing file means no session. A file that cannot be read counts as paused (fail safe).
function sessionState(stateDir: string): "running" | "paused" | "unreadable" {
  const file = join(expandHome(stateDir), "session.json");
  if (!existsSync(file)) return "running";
  try {
    const session = JSON.parse(readFileSync(file, "utf8")) as { paused?: boolean };
    return session.paused === true ? "paused" : "running";
  } catch {
    return "unreadable";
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

  const { base, source: baseSource } = slug ? pickBase(slug, settings, account, repoRoot) : { base: null, source: "none" };
  const accountEnv = account ? (tokenEnv(account, repoRoot) ?? undefined) : undefined;
  const baseExists = base ? run("git", ["ls-remote", "--exit-code", "--heads", "origin", base], repoRoot, accountEnv) !== null : false;
  if (base && !baseExists) problems.push({ code: "base-missing", message: `Branch ${base} does not exist on origin.` });
  if (slug && !base) problems.push({ code: "no-base", message: "Could not find the integration branch." });

  const mergeBase = base && baseExists ? run("git", ["merge-base", "HEAD", `origin/${base}`], repoRoot) : null;
  if (base && baseExists && !mergeBase) {
    problems.push({ code: "no-merge-base", message: `origin/${base} is not fetched. Run: <ghEnv> git fetch origin ${base}. Then run preflight again.` });
  }

  const files = diffStats(mergeBase ?? "HEAD", repoRoot);
  const lines = files.filter((f) => f.counted).reduce((sum, f) => sum + f.lines, 0);
  if (files.length === 0 && mergeBase) problems.push({ code: "no-changes", message: "There is nothing to ship." });
  if (lines > settings.prSizeCapLines) {
    problems.push({ code: "too-big", message: `${lines} lines changed. The limit is ${settings.prSizeCapLines}. Split the change.` });
  }

  const now = new Date();
  const afterCutoff = isAfterCutoff({ hours: now.getHours(), minutes: now.getMinutes() }, settings.cutoffTime);
  if (afterCutoff && base && MAIN_BRANCHES.has(base)) {
    problems.push({ code: "cutoff", message: `It is after ${settings.cutoffTime}. No PR opens to ${base} until ${NIGHT_END}.` });
  }

  const session = sessionState(settings.stateDir);
  if (session === "paused") problems.push({ code: "session-paused", message: "The session is paused." });
  if (session === "unreadable") problems.push({ code: "session-unreadable", message: "session.json cannot be read, so the session counts as paused." });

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
    account,
    accountSource,
    ghEnv: account ? `GH_TOKEN="$(gh auth token --user ${account})"` : null,
    lines,
    cap: settings.prSizeCapLines,
    files,
    uiFiles: files.map((f) => f.path).filter(isUiFile),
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
