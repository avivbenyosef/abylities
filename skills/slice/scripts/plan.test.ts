// Tests for the plan progress list. Run: node --test skills/slice/scripts/

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { calibrate, calibrateAll, formatRow, parseRow, pickPlan, planForBranch, progress, readRows, startRow, tickRow, writeRows, type Row } from "./plan.ts";

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "plan.ts");
const at = (h: number, m: number) => new Date(2026, 11, 22, h, m);

const TABLE_PLAN = `# Loop

## Slices
| # | Title | Files | Est. lines | Tier guess | Depends on | Agent min |
|---|-------|-------|-----------:|------------|------------|----------:|
| 1 | Read the list | plan.ts | 190 | T2 | - | 15 |
| 2 | Write · the list | SKILL.md | 40 | T1 | 1 | ~6 |

Total: 2 slices, about 21 agent minutes.

## Question
Approve?
`;

function row(n: number, state: Row["state"], est: number | null, actual: number | null = null): Row {
  return { n, title: `s${n}`, state, est, actual, startedAt: null, branch: null, pr: null };
}

test("a row round-trips through its line", () => {
  const lines = ["- [ ] 2. Label each PR · est 20", "- [~] 2. Label each PR · est 20 · started 2026-12-22 09:10 · branch ship-labels", "- [x] 2. Label each PR · est 20 · actual 9 · #12"];
  for (const line of lines) assert.equal(formatRow(parseRow(line)!), line);
  assert.deepEqual(parseRow(lines[1]), { n: 2, title: "Label each PR", state: "started", est: 20, actual: null, startedAt: "2026-12-22 09:10", branch: "ship-labels", pr: null });
  assert.equal(parseRow("- [X] 1. Done · est 5")?.state, "done");
  assert.equal(parseRow("| 1 | not a row |"), null);
});

test("an old plan reads its rows from the Slices table", () => {
  const { rows, source } = readRows(TABLE_PLAN);
  assert.equal(source, "table");
  assert.deepEqual(rows.map((r) => [r.n, r.title, r.est, r.state]), [[1, "Read the list", 15, "todo"], [2, "Write - the list", 6, "todo"]]);
  assert.equal(readRows("# nothing\n").source, "none");
});

test("the first write adds a Progress section after Slices, later writes replace it", () => {
  const { rows } = readRows(TABLE_PLAN);
  const once = writeRows(TABLE_PLAN, rows);
  assert.match(once, /Total: 2 slices.*\n\n## Progress\n\n- \[ \] 1\. Read the list · est 15\n- \[ \] 2\. Write - the list · est 6\n\n## Question/s);
  startRow(rows, "loop-1", at(9, 0));
  const twice = writeRows(once, rows);
  assert.equal(twice.match(/## Progress/g)?.length, 1);
  assert.equal(readRows(twice).source, "progress");
  assert.equal(readRows(twice).rows[0].state, "started");
  assert.match(writeRows("# x", [row(1, "todo", 3)]), /^# x\n\n## Progress\n\n- \[ \] 1\. s1 · est 3\n$/);
});

test("start resumes a started slice, then takes the first one not started", () => {
  const rows = [row(1, "done", 5, 4), row(2, "todo", 10), row(3, "todo", 10)];
  const first = startRow(rows, "b2", at(9, 0));
  assert.equal(first.row?.n, 2);
  assert.equal(first.resumed, false);
  assert.equal(first.row?.startedAt, "2026-12-22 09:00");
  // On its own branch, slice 2 resumes. From another branch, the next slice starts.
  assert.deepEqual([startRow(rows, "x", at(9, 5), null, "b2").row?.n, startRow(rows, "x", at(9, 5), null, "b2").resumed], [2, true]);
  assert.equal(startRow(rows, "b2", at(9, 5)).resumed, true);
  assert.equal(startRow(rows, "x", at(9, 5), 2, "main").problem, "slice-started");
  assert.equal(startRow(rows, "b3", at(9, 5), null, "main").row?.n, 3);
  assert.equal(startRow(rows, "x", at(9, 5), 1).problem, "slice-done");
  assert.equal(startRow(rows, "x", at(9, 5), 9).problem, "no-such-slice");
  assert.equal(startRow([row(1, "done", 5)], "x", at(9, 5)).problem, "plan-done");
});

test("estimates with ~ or min still parse, unknown fields and CRLF survive a rewrite", () => {
  const r = parseRow("- [ ] 1. a · est ~15 · T2 · note\r")!;
  assert.deepEqual([r.est, r.rest], [15, ["T2", "note"]]);
  assert.equal(parseRow("- [x] 2. b · est 10 min · actual 4 · #3")?.est, 10);
  assert.equal(formatRow(r), "- [ ] 1. a · est 15 · T2 · note");
  const crlf = "## Progress\r\n- [x] 1. a · est 5 · actual 3 · #7\r\n- [ ] 2. b · est 4\r\n";
  assert.deepEqual(readRows(crlf).rows.map((x) => x.state), ["done", "todo"]);
  const extraCol = "## Slices\n| # | Title | Agent min | PR |\n|---|---|---:|---|\n| 1 | a | 12 | - |\n";
  assert.equal(readRows(extraCol).rows[0].est, 12);
});

test("tick records wall-clock minutes and the PR", () => {
  const rows = [row(1, "todo", 15), row(2, "todo", 6)];
  startRow(rows, "loop-1", at(9, 0));
  assert.equal(tickRow(rows, 15, at(9, 12), { branch: "other" }).problem, "no-started-slice");
  const t = tickRow(rows, 15, at(9, 12), { branch: "loop-1" });
  assert.deepEqual(t.row, { n: 1, title: "s1", state: "done", est: 15, actual: 12, startedAt: null, branch: null, pr: 15 });
  assert.equal(tickRow(rows, 15, at(9, 13), { n: 1 }).problem, "slice-done");
  // A slice built without start has no start time, so no actual.
  assert.equal(tickRow(rows, 16, at(9, 20), { n: 2 }).row?.actual, null);
  assert.equal(progress(rows).finished, true);
});

test("calibration needs 5 pairs and uses the median ratio", () => {
  const four = [row(1, "done", 10, 5), row(2, "done", 20, 8), row(3, "done", 10, 3), row(4, "done", 10, 40)];
  assert.deepEqual(calibrate(four), { pairs: 4, ratio: 0.45, calibrated: false });
  const five = [...four, row(5, "done", 10, 4), row(6, "done", null, 4), row(7, "todo", 10), row(8, "done", 10, null)];
  assert.deepEqual(calibrate(five), { pairs: 5, ratio: 0.4, calibrated: true });
  assert.deepEqual(calibrate([]), { pairs: 0, ratio: null, calibrated: false });
});

test("progress scales the minutes left only when calibrated", () => {
  const rows = [row(1, "done", 10, 4), row(2, "started", 20), row(3, "todo", 30)];
  const raw = progress(rows);
  assert.deepEqual([raw.done, raw.total, raw.started?.n, raw.next?.n, raw.minutesLeft, raw.calibrated, raw.finished], [1, 3, 2, 3, 50, false, false]);
  assert.equal(progress(rows, { pairs: 3, ratio: 0.5, calibrated: false }).minutesLeft, 50);
  assert.equal(progress(rows, { pairs: 6, ratio: 0.5, calibrated: true }).minutesLeft, 25);
});

test("pick the plan with a slice on this branch, else the newest open plan", () => {
  const done = { file: "2026-12-23-done.md", md: "## Progress\n- [x] 1. a · est 1 · actual 1 · #1\n" };
  const older = { file: "2026-12-20-old.md", md: "## Progress\n- [~] 1. a · est 1 · started 2026-12-20 10:00 · branch feat/x\n" };
  const newer = { file: "2026-12-22-new.md", md: TABLE_PLAN };
  assert.equal(pickPlan([older, newer, done], "feat/x"), older.file);
  assert.equal(pickPlan([older, newer, done], "main"), newer.file);
  assert.equal(pickPlan([done], "main"), null);
  assert.deepEqual(planForBranch([newer, older], "feat/x")?.row.n, 1);
  assert.equal(planForBranch([newer, older], "main"), null);
  assert.equal(planForBranch([older], null), null);
});

test("cli: start, tick and calibrate change only the plan file", () => {
  const state = mkdtempSync(join(tmpdir(), "plan-state-"));
  try {
    const dir = join(state, "plans", "repo");
    mkdirSync(dir, { recursive: true });
    const plan = join(dir, "2026-12-22-loop.md");
    writeFileSync(plan, TABLE_PLAN);
    const cli = (...args: string[]) => JSON.parse(execFileSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" }));
    assert.equal(cli("start", "--plan", plan).problems[0].code, "no-branch");
    const s = cli("start", "--plan", plan, "--branch", "loop-1");
    assert.deepEqual([s.ok, s.slice.n, s.resumed, s.progress.total], [true, 1, false, 2]);
    assert.match(readFileSync(plan, "utf8"), /- \[~\] 1\. Read the list · est 15 · started \S+ \S+ · branch loop-1/);
    assert.equal(cli("tick", "--plan", plan, "--pr", "x").problems[0].code, "bad-pr");
    const t = cli("tick", "--plan", plan, "--pr", "15", "--branch", "loop-1");
    assert.deepEqual([t.ok, t.slice.state, t.slice.pr, t.progress.next.n], [true, "done", 15, 2]);
    assert.equal(cli("show", "--plan", plan).source, "progress");
    assert.deepEqual(cli("calibrate", "--state-dir", state).pairs, 1);
    assert.equal(calibrateAll(join(state, "missing")).pairs, 0);
    assert.equal(cli("show", "--plan", join(dir, "nope.md")).problems[0].code, "no-slices");
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
});
