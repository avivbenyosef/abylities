#!/usr/bin/env node
// State for the session skill. Every command prints one JSON object, also on
// errors, except `line`, which prints one plain line for a status line.
//
// Commands:
//   start --goal <text> [--stop HH:MM] [--override]   write the contract, or add a goal
//   start --stop HH:MM                                move the stop time of the running session
//   park --idea <text> [--minutes <n>]                append one line to inbox.md
//   park --goal <n|text>                              move an open goal to inbox.md (frees WIP)
//   done [--goal <n|text>]                            mark an open goal done
//   where                                             read-only facts for the where card
//   next [--branch <name>] [--slice <n>] [--plan <file>] [--override]
//                                                     start the next slice of this repo's plan
//   stop --bookmark <text>                            wrap up: pause shipping until morning
//   line                                              one line: goal | WIP n/cap | stop HH:MM
// Options for all: --repo <path> (default: the current folder), --no-gh
//
// Only start, park, done, next and stop write, and only inside stateDir. where and
// line change nothing. No command runs git or gh commands that change state.

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expandHome, isAfterCutoff, parseRemote, pickAccount, run, tokenEnv } from "../../ship/scripts/preflight.ts";
import { calibrateAll, pickPlan, progress, readRows, repoName, startedOn, startRow, withLock, writePlan, writeRows } from "../../slice/scripts/plan.ts";

export { repoName };

export interface Goal {
  text: string;
  repo: string | null;
  branch: string | null;
  startedAt: string;
  doneAt: string | null;
  parkedAt?: string | null;
}

export interface Session {
  version: 1;
  startedAt: string;
  stopAt: string;
  paused: boolean;
  pausedUntil: string | null;
  endedAt: string | null;
  goals: Goal[];
  overrides: string[];
}

interface Settings {
  ghAccounts: { owner: string; account: string }[];
  cutoffTime: string;
  wipCap: number;
  stateDir: string;
  defaultHours: number;
  maxReprompts: number;
  staleDays: number;
}

interface Problem {
  code: string;
  message: string;
}

const NIGHT_END_HOUR = 6;
// A session that is not stopped counts as over this long after its stop time.
const STALE_AFTER_STOP_MS = 6 * 60 * 60 * 1000;
const GOAL_LINE_MAX = 40;
const INBOX_LINE = /^- (\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2}) · /;
const VALUE_FLAGS = new Set(["goal", "stop", "idea", "minutes", "bookmark", "repo", "branch", "slice", "plan"]);
const SWITCH_FLAGS = new Set(["override", "no-gh"]);

// ---------- pure helpers (tested) ----------

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function localStamp(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function hhmm(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// The next time the clock shows HH:MM, after now. "18:00" at 19:00 is tomorrow.
export function parseStopTime(value: string, now: Date): Date | null {
  const m = value.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!m) return null;
  const stop = new Date(now);
  stop.setHours(Number(m[1]), Number(m[2]), 0, 0);
  if (stop <= now) stop.setDate(stop.getDate() + 1);
  return stop;
}

// The next 06:00 after now. Shipping stays paused until then after a stop.
export function nextMorning(now: Date): Date {
  const morning = new Date(now);
  morning.setHours(NIGHT_END_HOUR, 0, 0, 0);
  if (morning <= now) morning.setDate(morning.getDate() + 1);
  return morning;
}

export function isNight(now: Date, cutoffTime: string): boolean {
  return isAfterCutoff({ hours: now.getHours(), minutes: now.getMinutes() }, cutoffTime);
}

export function openGoals(session: Session | null): Goal[] {
  return session ? session.goals.filter((g) => !g.doneAt && !g.parkedAt) : [];
}

// The same rule as the ship preflight: a pause with no valid end stays on.
export function pauseActive(session: Session | null, now: Date): boolean {
  if (!session?.paused) return false;
  const until = session.pausedUntil ? new Date(session.pausedUntil) : null;
  return !(until && !Number.isNaN(until.getTime()) && now >= until);
}

// Running: not stopped and not long past its stop time.
export function isRunning(session: Session | null, now: Date): session is Session {
  if (!session || session.paused) return false;
  return now.getTime() - new Date(session.stopAt).getTime() < STALE_AFTER_STOP_MS;
}

export function minutesLeft(session: Session, now: Date): number {
  return Math.round((new Date(session.stopAt).getTime() - now.getTime()) / 60_000);
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").replace(/·/g, "-").trim();
}

function shorten(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

export function inboxLine(now: Date, repo: string | null, idea: string, minutes: number | null): string {
  const guess = minutes && minutes > 0 ? ` · ~${Math.round(minutes)} agent min` : "";
  return `- ${localStamp(now)} · ${repo ?? "no repo"} · ${oneLine(idea)}${guess}`;
}

export function parseInbox(text: string): { line: string; at: Date }[] {
  const items: { line: string; at: Date }[] = [];
  for (const line of text.split("\n")) {
    const m = line.match(INBOX_LINE);
    if (!m) continue;
    const [y, mo, d] = m[1].split("-").map(Number);
    items.push({ line, at: new Date(y, mo - 1, d, Number(m[2]), Number(m[3])) });
  }
  return items;
}

export function statusLine(session: Session | null, now: Date, wipCap: number): string {
  if (!session) return "no session";
  if (session.paused) {
    return pauseActive(session, now) ? `session stopped${session.pausedUntil ? ` until ${hhmm(new Date(session.pausedUntil))}` : ""}` : "no session";
  }
  if (!isRunning(session, now)) return "session over: start a new one";
  const open = openGoals(session);
  const goal = open.length === 0 ? "no open goal" : shorten(oneLine(open[0].text), GOAL_LINE_MAX) + (open.length > 1 ? ` +${open.length - 1}` : "");
  const left = minutesLeft(session, now);
  const stop = `stop ${hhmm(new Date(session.stopAt))}${left < 0 ? " (past)" : ""}`;
  return `${goal} | WIP ${open.length}/${wipCap} | ${stop}`;
}

export function findGoal(open: Goal[], query: string | null): Goal | null {
  if (!query) return open.length === 1 ? open[0] : null;
  const index = Number(query);
  if (Number.isInteger(index) && index >= 1 && index <= open.length) return open[index - 1];
  const q = query.toLowerCase();
  const matches = open.filter((g) => g.text.toLowerCase().includes(q));
  return matches.length === 1 ? matches[0] : null;
}

// Counts changed paths in `git status --porcelain=v2 -z`. A rename or copy
// entry ("2 ...") is followed by its original path, which is not a new change.
export function countChanged(porcelainV2: string): number {
  const entries = porcelainV2.split("\0").filter(Boolean);
  let count = 0;
  for (let i = 0; i < entries.length; i++) {
    if (/^[12u?] /.test(entries[i])) count++;
    if (entries[i].startsWith("2 ")) i++;
  }
  return count;
}

// Slice writes plans to <stateDir>/plans/<repo-name>/. Start lists them so the agent
// can tell whether a new feature goal already has a plan.
export function planFiles(stateDir: string, repo: string | null): { dir: string | null; files: string[] } {
  if (!repo) return { dir: null, files: [] };
  const dir = join(stateDir, "plans", repo);
  try {
    return { dir, files: readdirSync(dir).filter((f) => f.endsWith(".md")).sort() };
  } catch {
    return { dir, files: [] };
  }
}

// The plan for this repo and branch (see pickPlan), with its rows and progress.
export function planFor(stateDir: string, repo: string | null, branch: string | null, includeFinished = false) {
  const { dir, files } = planFiles(stateDir, repo);
  if (!dir) return null;
  const all = files.map((f) => ({ file: join(dir, f), md: readText(join(dir, f)) }));
  const file = pickPlan(all, branch, includeFinished);
  if (!file) return null;
  const md = all.find((p) => p.file === file)!.md;
  return { file, md, rows: readRows(md).rows };
}

// The value of --name: the next argument, unless it is absent or another flag
// of this script. "" means the flag is there with no value. null: no flag.
export function flagValue(argv: string[], name: string): string | null {
  const i = argv.indexOf(`--${name}`);
  if (i === -1) return null;
  const next = argv[i + 1];
  if (next === undefined) return "";
  const asFlag = next.startsWith("--") ? next.slice(2) : null;
  return asFlag !== null && (VALUE_FLAGS.has(asFlag) || SWITCH_FLAGS.has(asFlag)) ? "" : next;
}

// ---------- io ----------

const arg = (name: string) => flagValue(process.argv, name);
const has = (name: string) => process.argv.includes(`--${name}`);

function print(value: object): void {
  console.log(JSON.stringify(value, null, 2));
}

function readSettings(cwd: string): Settings | null {
  const configScript = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "scripts", "config.ts");
  const out = run(process.execPath, [configScript, "read", "session", "--project", cwd], cwd);
  if (!out) return null;
  try {
    return JSON.parse(out) as Settings;
  } catch {
    return null;
  }
}

function readSession(file: string): { session: Session | null; unreadable: boolean } {
  if (!existsSync(file)) return { session: null, unreadable: false };
  try {
    const session = JSON.parse(readFileSync(file, "utf8")) as Session;
    if (!Array.isArray(session.goals) || typeof session.stopAt !== "string") return { session: null, unreadable: true };
    return { session, unreadable: false };
  } catch {
    return { session: null, unreadable: true };
  }
}

// Write to a temp file, then rename. The ship skill reads session.json, and a
// half-written file would count as stopped.
function writeSession(file: string, session: Session): void {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(session, null, 2)}\n`);
  renameSync(temp, file);
}

// Two agents can run session commands at the same time. The lock (shared with
// plan.ts) makes each read-change-write of session.json whole, so no goal or stop gets lost.

function readText(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

function appendLine(file: string, line: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const text = readText(file);
  appendFileSync(file, `${text && !text.endsWith("\n") ? "\n" : ""}${line}\n`);
}

interface RepoFacts {
  root: string;
  name: string;
  worktree: boolean;
  branch: string | null;
  changedFiles: number;
  upstream: string | null;
  ahead: number | null;
  behind: number | null;
  lastCommit: string | null;
  slug: string | null;
}

// Read-only: --no-optional-locks keeps git status from taking the index lock
// while another agent commits in the same repo.
function repoFacts(start: string): RepoFacts | null {
  const git = (...args: string[]) => run("git", ["--no-optional-locks", ...args], start);
  const root = git("rev-parse", "--show-toplevel");
  if (!root) return null;
  const gitDir = git("rev-parse", "--absolute-git-dir");
  const commonDir = git("rev-parse", "--path-format=absolute", "--git-common-dir");
  const upstream = git("rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}");
  let ahead: number | null = null;
  let behind: number | null = null;
  if (upstream) {
    const counts = git("rev-list", "--left-right", "--count", "@{u}...HEAD");
    if (counts) [behind, ahead] = counts.split(/\s+/).map(Number);
  }
  const remote = git("remote", "get-url", "origin");
  return {
    root,
    name: repoName(root, commonDir),
    worktree: Boolean(gitDir && commonDir && gitDir !== commonDir),
    branch: git("branch", "--show-current") || null,
    changedFiles: countChanged(git("status", "--porcelain=v2", "-z", "--untracked-files=normal") ?? ""),
    upstream,
    ahead,
    behind,
    lastCommit: git("log", "-1", "--format=%h %s (%cr)"),
    slug: remote ? (parseRemote(remote)?.slug ?? null) : null,
  };
}

interface Pr {
  number: number;
  state: string;
  url: string;
  isDraft: boolean;
  reviewDecision: string;
  mergeStateStatus: string;
}

function ghEnvFor(repo: RepoFacts, settings: Settings): NodeJS.ProcessEnv | null {
  if (!repo.slug) return null;
  const { account } = pickAccount(repo.slug, settings, repo.root);
  return account ? tokenEnv(account, repo.root) : null;
}

function branchPr(repo: RepoFacts, env: NodeJS.ProcessEnv | null): Pr | null {
  if (!repo.branch || !env) return null;
  const out = run("gh", ["pr", "view", repo.branch, "--json", "number,state,url,isDraft,reviewDecision,mergeStateStatus"], repo.root, env);
  if (!out) return null;
  try {
    return JSON.parse(out) as Pr;
  } catch {
    return null;
  }
}

function mergedSince(repo: RepoFacts, env: NodeJS.ProcessEnv | null, since: Date): { number: number; title: string; url: string }[] | null {
  if (!env) return null;
  // GitHub reads a date-only qualifier as UTC. The UTC date is never after `since`.
  const day = since.toISOString().slice(0, 10);
  const out = run(
    "gh",
    ["pr", "list", "--author", "@me", "--state", "merged", "--search", `merged:>=${day}`, "--limit", "50", "--json", "number,title,url,mergedAt"],
    repo.root,
    env,
  );
  if (!out) return null;
  try {
    const prs = JSON.parse(out) as { number: number; title: string; url: string; mergedAt: string }[];
    return prs.filter((p) => new Date(p.mergedAt) >= since).map(({ number, title, url }) => ({ number, title, url }));
  } catch {
    return null;
  }
}

// ---------- commands ----------

const LOCK_BUSY: Problem = { code: "busy", message: "Another session command holds session.lock. Run the command again in a few seconds." };

function main(): void {
  const command = process.argv[2] ?? "";
  const start = resolve(arg("repo") || process.cwd());
  const repoRoot = run("git", ["rev-parse", "--show-toplevel"], start);
  const settings = readSettings(repoRoot ?? start);

  if (command === "line") {
    // A status line must never fail loudly.
    if (!settings) return void console.log("session: bad settings");
    const { session, unreadable } = readSession(join(expandHome(settings.stateDir), "session.json"));
    return void console.log(unreadable ? "session.json unreadable" : statusLine(session, new Date(), settings.wipCap));
  }

  if (!settings) return print({ ok: false, problems: [{ code: "bad-settings", message: "Could not read settings. Run: node scripts/config.ts validate" }] });

  const now = new Date();
  const stateDir = expandHome(settings.stateDir);
  const sessionFile = join(stateDir, "session.json");
  const inboxFile = join(stateDir, "inbox.md");
  const bookmarksFile = join(stateDir, "bookmarks.md");
  const night = isNight(now, settings.cutoffTime);
  const staleBefore = now.getTime() - settings.staleDays * 24 * 60 * 60 * 1000;
  const files = { session: sessionFile, inbox: inboxFile, bookmarks: bookmarksFile };
  const common = { now: localStamp(now), night, cutoffTime: settings.cutoffTime, wipCap: settings.wipCap, maxReprompts: settings.maxReprompts, files };
  // Git facts come first, outside the lock, so the lock is held only for the file work.
  const repo = command === "line" ? null : repoFacts(start);

  if (command === "start") {
    const goalText = oneLine(arg("goal") ?? "");
    const stopFlag = arg("stop");
    const stopAt = stopFlag !== null ? parseStopTime(stopFlag, now) : new Date(now.getTime() + settings.defaultHours * 60 * 60 * 1000);
    const override = has("override");
    const result = withLock(stateDir, () => {
      const { session, unreadable } = readSession(sessionFile);
      const problems: Problem[] = [];
      // A session past its stop time is over for start: the new goal gets a new contract.
      const live = isRunning(session, now) && minutesLeft(session, now) >= 0;
      const open = live ? openGoals(session) : [];
      const moveOnly = live && (!goalText || open.some((g) => g.text.toLowerCase() === goalText.toLowerCase()));
      if (!goalText && !(live && stopFlag !== null)) problems.push({ code: "no-goal", message: "Give the goal in one sentence: --goal \"...\"." });
      if (!stopAt) problems.push({ code: "bad-stop-time", message: `"${stopFlag}" is not a time. Use HH:MM, for example 18:00.` });
      if (night && !override && !moveOnly) {
        problems.push({ code: "after-cutoff", message: `It is after ${settings.cutoffTime}. Wind-down until 0${NIGHT_END_HOUR}:00: finish or park only. To start anyway, the user types "override".` });
      }
      if (!moveOnly && open.length >= settings.wipCap) {
        problems.push({ code: "wip-full", message: `${open.length} goals are open, the cap is ${settings.wipCap}. Finish one (done) or park one (park --goal) first.` });
      }
      if (problems.length) return { ok: false, ...common, problems, openGoals: open.map((g, i) => `${i + 1}. ${g.text}`) };

      let next: Session;
      if (moveOnly) {
        next = { ...session!, stopAt: stopFlag !== null ? stopAt!.toISOString() : session!.stopAt };
      } else {
        const goal: Goal = { text: goalText, repo: repo?.name ?? null, branch: repo?.branch ?? null, startedAt: now.toISOString(), doneAt: null };
        next = live
          ? { ...session!, goals: [...session!.goals, goal], stopAt: stopFlag !== null ? stopAt!.toISOString() : session!.stopAt }
          : { version: 1, startedAt: now.toISOString(), stopAt: stopAt!.toISOString(), paused: false, pausedUntil: null, endedAt: null, goals: [goal], overrides: [] };
      }
      const overrideLogged = night && override && !moveOnly;
      if (overrideLogged) next.overrides = [...next.overrides, now.toISOString()];
      writeSession(sessionFile, next);
      const inbox = parseInbox(readText(inboxFile));
      const bookmarks = readText(bookmarksFile).split("\n").filter((l) => l.startsWith("- "));
      return {
        ok: true,
        ...common,
        added: live && !moveOnly,
        stopMoved: moveOnly,
        replacedUnreadable: unreadable,
        overrideLogged,
        goal: goalText || null,
        openGoals: openGoals(next).map((g) => g.text),
        stopAt: hhmm(new Date(next.stopAt)),
        minutesLeft: minutesLeft(next, now),
        line: statusLine(next, now, settings.wipCap),
        lastBookmark: live ? null : (bookmarks.at(-1) ?? null),
        leftOpenFromLastSession: !live && session && !unreadable ? openGoals(session).map((g) => g.text) : [],
        inboxCount: inbox.length,
        staleCount: inbox.filter((i) => i.at.getTime() < staleBefore).length,
        plans: planFiles(stateDir, repo?.name ?? null),
      };
    });
    return print(result ?? { ok: false, ...common, problems: [LOCK_BUSY] });
  }

  if (command === "park") {
    const idea = oneLine(arg("idea") ?? "");
    const goalQuery = arg("goal");
    if (!idea && goalQuery === null) return print({ ok: false, ...common, problems: [{ code: "no-idea", message: "Give the idea: --idea \"...\", or an open goal: --goal 1." }] });
    const minutesRaw = arg("minutes");
    const minutes = minutesRaw ? Number(minutesRaw) : NaN;
    const result = withLock(stateDir, () => {
      const { session } = readSession(sessionFile);
      const running = isRunning(session, now);
      let text = idea;
      let parkedGoal: string | null = null;
      if (goalQuery !== null) {
        const open = openGoals(running ? session : null);
        const goal = findGoal(open, goalQuery);
        if (!goal) return { ok: false, ...common, problems: [{ code: "goal-not-found", message: "Name the open goal by its number or a word from it: --goal 1." }], openGoals: open.map((g, i) => `${i + 1}. ${g.text}`) };
        goal.parkedAt = now.toISOString();
        writeSession(sessionFile, session!);
        text = idea || goal.text;
        parkedGoal = goal.text;
      }
      const line = inboxLine(now, repo?.name ?? null, text, Number.isFinite(minutes) ? minutes : null);
      appendLine(inboxFile, line);
      return {
        ok: true,
        ...common,
        parked: line,
        parkedGoal,
        backTo: running ? (openGoals(session)[0]?.text ?? null) : null,
        line: running ? statusLine(session, now, settings.wipCap) : null,
        inboxCount: parseInbox(readText(inboxFile)).length,
      };
    });
    return print(result ?? { ok: false, ...common, problems: [LOCK_BUSY] });
  }

  if (command === "done") {
    const result = withLock(stateDir, () => {
      const { session } = readSession(sessionFile);
      if (!isRunning(session, now)) return { ok: false, ...common, problems: [{ code: "no-session", message: "No running session." }] };
      const open = openGoals(session);
      const goal = findGoal(open, arg("goal"));
      if (!goal) return { ok: false, ...common, problems: [{ code: "goal-not-found", message: "Name the goal by its number or a word from it: --goal 1." }], openGoals: open.map((g, i) => `${i + 1}. ${g.text}`) };
      goal.doneAt = now.toISOString();
      writeSession(sessionFile, session);
      return { ok: true, ...common, done: goal.text, openGoals: openGoals(session).map((g) => g.text), line: statusLine(session, now, settings.wipCap) };
    });
    return print(result ?? { ok: false, ...common, problems: [LOCK_BUSY] });
  }

  // The plan progress for where and next: slices done, the next one, minutes left.
  const planInfo = () => {
    const plan = planFor(stateDir, repo?.name ?? null, repo?.branch ?? null);
    return plan && { file: plan.file, ...progress(plan.rows, calibrateAll(stateDir)) };
  };

  if (command === "next") {
    const override = has("override");
    const sliceFlag = arg("slice");
    const n = sliceFlag ? Number(sliceFlag) : null;
    const branch = arg("branch") || null;
    const current = repo?.branch ?? null;
    const result = withLock(stateDir, () => {
      const { session } = readSession(sessionFile);
      const planFlag = arg("plan");
      const plan = planFlag ? { file: planFlag, md: readText(planFlag), rows: readRows(readText(planFlag)).rows } : planFor(stateDir, repo?.name ?? null, current, true);
      if (!plan || !plan.rows.length) return { ok: false, ...common, problems: [{ code: "no-plan", message: "No plan with slices for this repo. Plan one first with the slice skill." }] };
      const calibration = calibrateAll(stateDir);
      const facts = () => ({ plan: plan.file, progress: progress(plan.rows, calibration) });
      // An explicit stop ends all work, also the slice in progress.
      if (pauseActive(session, now)) return { ok: false, ...common, problems: [{ code: "session-stopped", message: "The session is stopped. Start a new one first." }], ...facts() };
      if (progress(plan.rows).finished) return { ok: false, ...common, problems: [{ code: "plan-done", message: "Every slice is shipped. Mark the goal done when the last PR merges." }], ...facts() };
      // Finishing the slice started on this branch is the current step: no stop-time or night check.
      const mine = startedOn(plan.rows, current);
      if (mine && (n === null || n === mine.n)) return { ok: true, ...common, slice: mine, resumed: true, ...facts() };
      const running = isRunning(session, now);
      const problems: Problem[] = [];
      if (running && minutesLeft(session, now) < 0) {
        problems.push({ code: "past-stop", message: `The stop time ${hhmm(new Date(session.stopAt))} is past. Offer the wrap-up. To start the next slice anyway, the user types "override".` });
      }
      if (night) problems.push({ code: "after-cutoff", message: `It is after ${settings.cutoffTime}. Wind-down until 0${NIGHT_END_HOUR}:00: no new slice. To start anyway, the user types "override".` });
      if (problems.length && !override) return { ok: false, ...common, problems, ...facts() };
      if (!branch) {
        const upcoming = n === null ? progress(plan.rows).next : (plan.rows.find((r) => r.n === n) ?? null);
        return { ok: false, ...common, problems: [{ code: "no-branch", message: "Name the branch for this slice, then run next again with --branch <name>." }], slice: upcoming, ...facts() };
      }
      const picked = startRow(plan.rows, branch, now, n, current);
      if (picked.problem) return { ok: false, ...common, problems: [{ code: picked.problem, message: `Slice ${n ?? ""} cannot start: ${picked.problem}.` }], slice: picked.row, ...facts() };
      if (!picked.resumed) writePlan(plan.file, writeRows(plan.md, plan.rows));
      const overrideLogged = override && problems.length > 0 && running;
      if (overrideLogged) writeSession(sessionFile, { ...session!, overrides: [...session!.overrides, now.toISOString()] });
      return { ok: true, ...common, slice: picked.row, resumed: picked.resumed, overrideLogged, noSession: !running, ...facts() };
    });
    return print(result ?? { ok: false, ...common, problems: [LOCK_BUSY] });
  }

  if (command === "where" || command === "stop") {
    const env = repo && !has("no-gh") ? ghEnvFor(repo, settings) : null;
    const pr = repo ? branchPr(repo, env) : null;
    const describe = (session: Session | null, unreadable: boolean) => {
      const running = isRunning(session, now);
      const inbox = parseInbox(readText(inboxFile));
      return {
        session: session && {
          running,
          stopped: pauseActive(session, now),
          over: !running && !session.paused,
          startedAt: localStamp(new Date(session.startedAt)),
          stopAt: hhmm(new Date(session.stopAt)),
          minutesLeft: minutesLeft(session, now),
          pastStop: running && minutesLeft(session, now) < 0,
          pausedUntil: session.paused && session.pausedUntil ? localStamp(new Date(session.pausedUntil)) : null,
          openGoals: openGoals(session).map((g) => ({ text: g.text, repo: g.repo, branch: g.branch })),
          doneGoals: session.goals.filter((g) => g.doneAt).map((g) => g.text),
        },
        sessionUnreadable: unreadable,
        line: statusLine(session, now, settings.wipCap),
        repo,
        pr,
        ghChecked: Boolean(env),
        plan: planInfo(),
        inboxCount: inbox.length,
        staleCount: inbox.filter((i) => i.at.getTime() < staleBefore).length,
      };
    };
    if (command === "where") {
      const { session, unreadable } = readSession(sessionFile);
      return print({ ok: true, ...common, ...describe(session, unreadable) });
    }

    const bookmark = oneLine(arg("bookmark") ?? "");
    const merged = (session: Session) => (repo ? mergedSince(repo, env, new Date(session.startedAt)) : null);
    const before = readSession(sessionFile).session;
    // gh runs before the lock; it can take seconds.
    const mergedPrs = before && !before.paused ? merged(before) : null;
    const result = withLock(stateDir, () => {
      const { session, unreadable } = readSession(sessionFile);
      const facts = describe(session, unreadable);
      // A session that ran past its stop time without a stop can still be wrapped up.
      if (!session || session.paused) return { ok: false, ...common, ...facts, problems: [{ code: "no-session", message: "No session to stop." }] };
      if (!bookmark) return { ok: false, ...common, ...facts, problems: [{ code: "no-bookmark", message: "Give one bookmark line: where to start next time. --bookmark \"...\"." }] };
      const since = new Date(session.startedAt);
      const parked = parseInbox(readText(inboxFile)).filter((i) => i.at >= new Date(since.getTime() - 60_000)).map((i) => i.line);
      const until = nextMorning(now);
      const stopped: Session = { ...session, paused: true, pausedUntil: until.toISOString(), endedAt: now.toISOString() };
      writeSession(sessionFile, stopped);
      const mark = `- ${localStamp(now)} · ${repo?.name ?? "no repo"} · ${repo?.branch ?? "no branch"} · ${bookmark}`;
      appendLine(bookmarksFile, mark);
      return {
        ok: true,
        ...common,
        ...facts,
        line: statusLine(stopped, now, settings.wipCap),
        wrapUp: { done: facts.session!.doneGoals, notDone: facts.session!.openGoals.map((g) => g.text), parked, merged: mergedPrs, bookmark: mark },
        shippingPausedUntil: localStamp(until),
      };
    });
    return print(result ?? { ok: false, ...common, problems: [LOCK_BUSY] });
  }

  print({ ok: false, problems: [{ code: "bad-command", message: "Commands: start, park, done, next, where, stop, line." }] });
}

if (import.meta.main) main();
