#!/usr/bin/env node
// A plan's progress list: one line per slice, so session, slice and ship share
// one loop. Every command prints one JSON object, also on errors.
//
//   - [ ] 2. Label each PR · est 20
//   - [~] 2. Label each PR · est 20 · started 2026-12-22 09:10 · branch ship-labels
//   - [x] 2. Label each PR · est 20 · actual 9 · #12
//
// Commands:
//   show --plan <file>                                   the rows and the progress
//   start --plan <file> --branch <name> [--slice <n>]    mark the next slice started
//   tick --plan <file> --pr <n> [--branch <name> | --slice <n>]   mark a started slice shipped
//   calibrate [--state-dir <dir>]                        median actual/est over all plans
//
// `est` is always the raw guess, before calibration, so actual/est stays one
// scale across plans. A plan with no "## Progress" section gets one from its
// "## Slices" table on the first write. Only start and tick write, and only the plan file.

import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

export type RowState = "todo" | "started" | "done";

export interface Row {
  n: number;
  title: string;
  state: RowState;
  est: number | null;
  actual: number | null;
  startedAt: string | null; // local "YYYY-MM-DD HH:MM"
  branch: string | null;
  pr: number | null;
  rest?: string[]; // fields this script does not know, kept as written
}

export interface Calibration {
  pairs: number;
  ratio: number | null;
  calibrated: boolean;
}

export const CALIBRATE_MIN_PAIRS = 5;
const MARK: Record<string, RowState> = { " ": "todo", "~": "started", x: "done", X: "done" };
const MARK_OF: Record<RowState, string> = { todo: " ", started: "~", done: "x" };
const ROW = /^- \[([ ~xX])\] (\d+)\. (.*)$/;
const STAMP = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/;

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function localStamp(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function parseStamp(stamp: string): Date | null {
  const m = stamp.match(STAMP);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])) : null;
}

// "·" separates the fields, so a title must not hold one.
function clean(text: string): string {
  return text.replace(/·/g, "-").replace(/\s+/g, " ").trim();
}

// "15", "~15" and "15 min" are all 15.
function num(text: string | undefined): number | null {
  const m = text?.trim().match(/^~?\s*(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
}

export function parseRow(line: string): Row | null {
  const m = line.replace(/\r$/, "").match(ROW);
  if (!m) return null;
  const [title, ...fields] = m[3].split(" · ");
  const row: Row = { n: Number(m[2]), title: title.trim(), state: MARK[m[1]], est: null, actual: null, startedAt: null, branch: null, pr: null };
  for (const field of fields) {
    const f = field.trim();
    if (f.startsWith("est ")) row.est = num(f.slice(4));
    else if (f.startsWith("actual ")) row.actual = num(f.slice(7));
    else if (f.startsWith("started ")) row.startedAt = f.slice(8).trim();
    else if (f.startsWith("branch ")) row.branch = f.slice(7).trim();
    else if (/^#\d+$/.test(f)) row.pr = Number(f.slice(1));
    else if (f) (row.rest ??= []).push(f);
  }
  return row;
}

export function formatRow(row: Row): string {
  const fields = [`${row.n}. ${clean(row.title)}`];
  if (row.est !== null) fields.push(`est ${row.est}`);
  if (row.state === "started" && row.startedAt) fields.push(`started ${row.startedAt}`);
  if (row.state === "started" && row.branch) fields.push(`branch ${row.branch}`);
  if (row.state === "done" && row.actual !== null) fields.push(`actual ${row.actual}`);
  if (row.state === "done" && row.pr !== null) fields.push(`#${row.pr}`);
  fields.push(...(row.rest ?? []));
  return `- [${MARK_OF[row.state]}] ${fields.join(" · ")}`;
}

// The lines of a "## <name>" section, without its heading: [start, end) indexes.
function section(lines: string[], name: string): [number, number] | null {
  const head = lines.findIndex((l) => l.trim().toLowerCase() === `## ${name}`);
  if (head === -1) return null;
  let end = lines.findIndex((l, i) => i > head && /^## /.test(l));
  if (end === -1) end = lines.length;
  return [head + 1, end];
}

function cells(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
}

// Older plans have only the Slices table: # | Title | ... | Agent min (last).
export function rowsFromTable(md: string): Row[] {
  const lines = md.split(/\r?\n/);
  const range = section(lines, "slices");
  if (!range) return [];
  const rows: Row[] = [];
  let minCol = -1;
  for (const line of lines.slice(...range)) {
    if (!line.trim().startsWith("|")) continue;
    const c = cells(line);
    if (!/^\d+$/.test(c[0] ?? "")) {
      const header = c.findIndex((h) => /\bmin\b/i.test(h));
      if (header > 0) minCol = header;
      continue;
    }
    rows.push({ n: Number(c[0]), title: clean(c[1] ?? ""), state: "todo", est: num(minCol > 0 ? c[minCol] : c.at(-1)), actual: null, startedAt: null, branch: null, pr: null });
  }
  return rows;
}

export function readRows(md: string): { rows: Row[]; source: "progress" | "table" | "none" } {
  const lines = md.split(/\r?\n/);
  const range = section(lines, "progress");
  if (range) {
    const rows = lines.slice(...range).map(parseRow).filter((r): r is Row => r !== null);
    if (rows.length) return { rows, source: "progress" };
  }
  const table = rowsFromTable(md);
  return table.length ? { rows: table, source: "table" } : { rows: [], source: "none" };
}

// Replaces the Progress section, or adds it after the Slices section.
export function writeRows(md: string, rows: Row[]): string {
  const lines = md.split(/\r?\n/);
  const body = ["", ...rows.map(formatRow), ""];
  const range = section(lines, "progress");
  if (range) {
    lines.splice(range[0], range[1] - range[0], ...body);
    return lines.join("\n");
  }
  const slices = section(lines, "slices");
  const at = slices ? slices[1] : lines.length;
  const block = ["## Progress", ...body];
  if (at === lines.length && lines.at(-1) !== "") block.unshift("");
  lines.splice(at, 0, ...block);
  return lines.join("\n");
}

export function progress(rows: Row[], calibration: Calibration | null = null) {
  const done = rows.filter((r) => r.state === "done").length;
  const started = rows.find((r) => r.state === "started") ?? null;
  const next = rows.find((r) => r.state === "todo") ?? null;
  const rawLeft = rows.filter((r) => r.state !== "done").reduce((sum, r) => sum + (r.est ?? 0), 0);
  const calibrated = Boolean(calibration?.calibrated && calibration.ratio);
  const minutesLeft = Math.round(rawLeft * (calibrated ? calibration!.ratio! : 1));
  return { done, total: rows.length, started, next, minutesLeft, calibrated, finished: rows.length > 0 && done === rows.length };
}

// The slice started on the current branch, if any. A slice started on another
// branch belongs to another worktree or agent, so it is not resumed here.
export function startedOn(rows: Row[], current: string | null): Row | null {
  return (current && rows.find((r) => r.state === "started" && r.branch === current)) || null;
}

// The slice to build: the one started on this branch (resume), else slice n,
// else the first one not started.
export function startRow(rows: Row[], branch: string, now: Date, n: number | null = null, current: string | null = null): { row: Row | null; resumed: boolean; problem: string | null } {
  const mine = startedOn(rows, current) ?? startedOn(rows, branch);
  if (mine && (n === null || n === mine.n)) return { row: mine, resumed: true, problem: null };
  if (n !== null) {
    const row = rows.find((r) => r.n === n) ?? null;
    if (!row) return { row: null, resumed: false, problem: "no-such-slice" };
    if (row.state === "done") return { row, resumed: false, problem: "slice-done" };
    if (row.state === "started") return { row, resumed: false, problem: "slice-started" };
    Object.assign(row, { state: "started", startedAt: localStamp(now), branch });
    return { row, resumed: false, problem: null };
  }
  const next = rows.find((r) => r.state === "todo");
  if (!next) return { row: null, resumed: false, problem: "plan-done" };
  Object.assign(next, { state: "started", startedAt: localStamp(now), branch });
  return { row: next, resumed: false, problem: null };
}

// Actual minutes are wall-clock from start to PR, waits included.
export function tickRow(rows: Row[], pr: number, now: Date, by: { branch?: string | null; n?: number | null }): { row: Row | null; problem: string | null } {
  const row = by.n != null ? rows.find((r) => r.n === by.n) : rows.find((r) => r.state === "started" && r.branch === by.branch);
  if (!row) return { row: null, problem: "no-started-slice" };
  if (row.state === "done") return { row, problem: "slice-done" };
  const started = row.startedAt ? parseStamp(row.startedAt) : null;
  row.actual = started ? Math.max(0, Math.round((now.getTime() - started.getTime()) / 60_000)) : null;
  Object.assign(row, { state: "done", pr, startedAt: null, branch: null });
  return { row, problem: null };
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function calibrate(rows: Row[]): Calibration {
  const ratios = rows.filter((r) => r.state === "done" && r.est && r.est > 0 && r.actual !== null).map((r) => r.actual! / r.est!);
  const m = median(ratios);
  return { pairs: ratios.length, ratio: m === null ? null : Math.round(m * 100) / 100, calibrated: ratios.length >= CALIBRATE_MIN_PAIRS && m !== null && m > 0 };
}

export function expandHome(path: string): string {
  return path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path;
}

// Plans live in <stateDir>/plans/<repo-name>/. A worktree or a clone in another
// folder uses the name of the main checkout, so every agent finds the same plans.
export function repoName(root: string, commonDir: string | null): string {
  return commonDir && basename(commonDir) === ".git" ? basename(dirname(commonDir)) : basename(root);
}

// Every plan file under <stateDir>/plans/<repo>/.
export function allPlanFiles(stateDir: string): string[] {
  const root = join(expandHome(stateDir), "plans");
  const files: string[] = [];
  let repos: string[] = [];
  try {
    repos = readdirSync(root);
  } catch {
    return files;
  }
  for (const repo of repos) {
    try {
      for (const f of readdirSync(join(root, repo))) if (f.endsWith(".md")) files.push(join(root, repo, f));
    } catch {
      // Not a folder.
    }
  }
  return files.sort();
}

export function calibrateAll(stateDir: string): Calibration {
  return calibrate(allPlanFiles(stateDir).flatMap((f) => readRows(readText(f)).rows));
}

// The plan for this branch: one with a slice started on it, else the newest
// plan (file names start with the date) that still has slices left.
export function pickPlan(files: { file: string; md: string }[], branch: string | null, includeFinished = false): string | null {
  const parsed = files.map(({ file, md }) => ({ file, rows: readRows(md).rows }));
  const onBranch = parsed.find((p) => branch && p.rows.some((r) => r.state === "started" && r.branch === branch));
  if (onBranch) return onBranch.file;
  const open = parsed.filter((p) => p.rows.length && (includeFinished || p.rows.some((r) => r.state !== "done"))).sort((a, b) => b.file.localeCompare(a.file));
  return open[0]?.file ?? null;
}

// The plan with a slice started on this branch, or null. Ship uses it.
export function planForBranch(files: { file: string; md: string }[], branch: string | null): { file: string; row: Row } | null {
  if (!branch) return null;
  for (const { file, md } of files) {
    const row = readRows(md).rows.find((r) => r.state === "started" && r.branch === branch);
    if (row) return { file, row };
  }
  return null;
}

export function readText(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

const LOCK_WAIT_MS = 5_000;
const LOCK_STALE_MS = 30_000;

// session.ts and ship both rewrite plan files. One lock in stateDir makes each
// read-change-write whole, so a start and a tick never lose each other's line.
export function withLock<T>(stateDir: string, body: () => T): T | null {
  mkdirSync(stateDir, { recursive: true });
  const lock = join(stateDir, "session.lock");
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      closeSync(openSync(lock, "wx"));
      break;
    } catch {
      try {
        if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) rmSync(lock, { force: true });
      } catch {
        // The lock went away; try again.
      }
      if (Date.now() > deadline) return null;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try {
    return body();
  } finally {
    rmSync(lock, { force: true });
  }
}

// A plan at <stateDir>/plans/<repo>/<file> locks <stateDir>.
export function stateDirOf(planFile: string): string {
  const repoDir = dirname(planFile);
  return basename(dirname(repoDir)) === "plans" ? dirname(dirname(repoDir)) : repoDir;
}

export function writePlan(file: string, md: string): void {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, md);
  renameSync(tmp, file);
}

// ---------- cli ----------

function flag(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`);
  const v = i === -1 ? undefined : process.argv[i + 1];
  return v === undefined || v.startsWith("--") ? null : v;
}

function print(value: object): void {
  console.log(JSON.stringify(value, null, 2));
}

function main(): void {
  const command = process.argv[2] ?? "";
  const now = new Date();

  if (command === "calibrate") {
    return print({ ok: true, ...calibrateAll(flag("state-dir") ?? "~/.local/state/abylities"), minPairs: CALIBRATE_MIN_PAIRS });
  }

  const file = flag("plan");
  if (!["show", "start", "tick"].includes(command)) return print({ ok: false, problems: [{ code: "bad-command", message: "Commands: show, start, tick, calibrate." }] });
  if (!file) return print({ ok: false, problems: [{ code: "no-plan", message: "Give the plan file: --plan <file>." }] });
  const sliceFlag = flag("slice");
  const n = sliceFlag === null ? null : Number(sliceFlag);
  if (n !== null && !Number.isInteger(n)) return print({ ok: false, plan: file, problems: [{ code: "bad-slice", message: "--slice takes a slice number." }] });
  const branch = flag("branch");
  const pr = Number(flag("pr"));
  if (command === "start" && !branch) return print({ ok: false, plan: file, problems: [{ code: "no-branch", message: "Give the branch the slice is built on: --branch <name>." }] });
  if (command === "tick" && (!Number.isInteger(pr) || pr <= 0)) return print({ ok: false, plan: file, problems: [{ code: "bad-pr", message: "Give the PR number: --pr <n>." }] });

  const body = () => {
    const md = readText(file);
    const { rows, source } = readRows(md);
    if (!rows.length) return { ok: false, plan: file, problems: [{ code: "no-slices", message: "The plan has no Progress list and no Slices table." }] };
    if (command === "show") return { ok: true, plan: file, source, rows, progress: progress(rows) };
    if (command === "start") {
      const result = startRow(rows, branch!, now, n);
      if (result.problem) return { ok: false, plan: file, problems: [{ code: result.problem, message: `Slice ${n ?? ""} cannot start: ${result.problem}.` }], progress: progress(rows) };
      if (!result.resumed) writePlan(file, writeRows(md, rows));
      return { ok: true, plan: file, slice: result.row, resumed: result.resumed, progress: progress(rows) };
    }
    const result = tickRow(rows, pr, now, { branch, n });
    if (result.problem) return { ok: false, plan: file, problems: [{ code: result.problem, message: "No started slice matches. Give --slice <n> or the branch it was started on." }], progress: progress(rows) };
    writePlan(file, writeRows(md, rows));
    return { ok: true, plan: file, slice: result.row, progress: progress(rows) };
  };
  if (command === "show") return print(body());
  print(withLock(stateDirOf(file), body) ?? { ok: false, plan: file, problems: [{ code: "busy", message: "Another command holds session.lock. Run the command again in a few seconds." }] });
}

if (import.meta.main) main();
