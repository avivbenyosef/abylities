// Tests for the session script. Run: node --test skills/session/scripts/

import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { sessionState } from "../../ship/scripts/preflight.ts";
import { countChanged, findGoal, flagValue, inboxLine, isRunning, nextMorning, parseInbox, parseStopTime, pauseActive, planFiles, repoName, statusLine, type Goal, type Session } from "./session.ts";

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "session.ts");
// From 06:00 to 06:00 is an empty night, so the tests never run "at night".
const NO_NIGHT = "06:00";

function at(h: number, m: number, day = 21): Date {
  return new Date(2026, 11, day, h, m, 0, 0);
}

function goal(text: string, done = false): Goal {
  return { text, repo: "r", branch: "b", startedAt: at(10, 0).toISOString(), doneAt: done ? at(11, 0).toISOString() : null };
}

function session(over: Partial<Session> = {}): Session {
  return { version: 1, startedAt: at(10, 0).toISOString(), stopAt: at(18, 0).toISOString(), paused: false, pausedUntil: null, endedAt: null, goals: [goal("cockpit drawer")], overrides: [], ...over };
}

function fixture(cutoffTime = NO_NIGHT, extra: object = {}): { repo: string; state: string; cleanup: () => void } {
  const repo = mkdtempSync(join(tmpdir(), "session-repo-"));
  const state = mkdtempSync(join(tmpdir(), "session-state-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "ignore" });
  git("init", "-q", "-b", "main");
  git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init");
  writeFileSync(join(repo, ".abylities.json"), JSON.stringify({ stateDir: state, cutoffTime, ...extra }));
  return { repo, state, cleanup: () => [repo, state].forEach((d) => rmSync(d, { recursive: true, force: true })) };
}

function cli(repo: string, ...args: string[]): any {
  const out = execFileSync(process.execPath, [SCRIPT, ...args, "--repo", repo, "--no-gh"], { encoding: "utf8" });
  return args[0] === "line" ? out.trim() : JSON.parse(out);
}

test("a stop time is the next time the clock shows it", () => {
  assert.equal(parseStopTime("18:00", at(15, 0))?.getTime(), at(18, 0).getTime());
  assert.equal(parseStopTime("01:00", at(23, 0))?.getTime(), at(1, 0, 22).getTime());
  assert.equal(parseStopTime("9:30", at(8, 0))?.getTime(), at(9, 30).getTime());
  assert.equal(parseStopTime("15:00", at(15, 0))?.getTime(), at(15, 0, 22).getTime());
  for (const bad of ["6pm", "24:00", "18:60", "", "18"]) assert.equal(parseStopTime(bad, at(15, 0)), null, bad);
});

test("shipping pauses until the next 06:00", () => {
  assert.equal(nextMorning(at(18, 0)).getTime(), at(6, 0, 22).getTime());
  assert.equal(nextMorning(at(1, 30)).getTime(), at(6, 0).getTime());
  assert.equal(nextMorning(at(6, 0)).getTime(), at(6, 0, 22).getTime());
});

test("status line shows goal, WIP and stop time", () => {
  assert.equal(statusLine(null, at(15, 0), 3), "no session");
  assert.equal(statusLine(session(), at(15, 0), 3), "cockpit drawer | WIP 1/3 | stop 18:00");
  assert.equal(statusLine(session(), at(19, 0), 3), "cockpit drawer | WIP 1/3 | stop 18:00 (past)");
  assert.equal(statusLine(session(), at(0, 1, 22), 3), "session over: start a new one");
  assert.equal(statusLine(session({ goals: [goal("a", true), goal("b"), goal("c")] }), at(15, 0), 3), "b +1 | WIP 2/3 | stop 18:00");
  assert.equal(statusLine(session({ paused: true, pausedUntil: at(6, 0, 22).toISOString() }), at(19, 0), 3), "session stopped until 06:00");
  assert.match(statusLine(session({ goals: [goal("x".repeat(80))] }), at(15, 0), 3), /^x{39}… \| WIP 1\/3/);
});

test("a session is over 6 hours after its stop time", () => {
  assert.equal(isRunning(session(), at(23, 59)), true);
  assert.equal(isRunning(session(), at(0, 1, 22)), false);
  assert.equal(isRunning(session({ paused: true }), at(15, 0)), false);
  assert.equal(isRunning(null, at(15, 0)), false);
});

test("goals are found by number or by one matching word", () => {
  const open = [goal("cockpit drawer"), goal("intake form")];
  assert.equal(findGoal(open, "2")?.text, "intake form");
  assert.equal(findGoal(open, "DRAWER")?.text, "cockpit drawer");
  assert.equal(findGoal(open, null), null);
  assert.equal(findGoal([open[0]], null)?.text, "cockpit drawer");
  assert.equal(findGoal(open, "o"), null);
  assert.equal(findGoal(open, "3"), null);
});

test("an inbox line is one line and parses back", () => {
  const line = inboxLine(at(14, 5), "cockpit", "redo the\nwhole · intake  skill", 40);
  assert.equal(line, "- 2026-12-21 14:05 · cockpit · redo the whole - intake skill · ~40 agent min");
  assert.equal(inboxLine(at(14, 5), null, "x", null), "- 2026-12-21 14:05 · no repo · x");
  const items = parseInbox(`# inbox\n${line}\nnot an item\n- 2026-11-01 09:00 · r · old\n`);
  assert.deepEqual(items.map((i) => i.at.getTime()), [at(14, 5).getTime(), new Date(2026, 10, 1, 9, 0).getTime()]);
});

test("start, park, done, where and stop work together", () => {
  const { repo, state, cleanup } = fixture(NO_NIGHT, { wipCap: 2 });
  try {
    const first = cli(repo, "start", "--goal", "cockpit drawer", "--stop", "23:59");
    assert.equal(first.ok, true);
    assert.equal(first.added, false);
    assert.match(first.line, /^cockpit drawer \| WIP 1\/2 \| stop 23:59/);

    assert.equal(cli(repo, "start", "--goal", "intake form").added, true);
    const full = cli(repo, "start", "--goal", "third thing");
    assert.equal(full.ok, false);
    assert.equal(full.problems[0].code, "wip-full");

    const parked = cli(repo, "park", "--idea", "redo the intake skill", "--minutes", "40");
    assert.equal(parked.backTo, "cockpit drawer");
    assert.match(readFileSync(join(state, "inbox.md"), "utf8"), /· redo the intake skill · ~40 agent min\n$/);

    assert.equal(cli(repo, "done", "--goal", "intake").done, "intake form");
    assert.equal(cli(repo, "done", "--goal", "nothing").problems[0].code, "goal-not-found");

    const before = readFileSync(join(state, "session.json"), "utf8");
    const where = cli(repo, "where");
    assert.equal(where.session.openGoals.length, 1);
    assert.equal(where.repo.branch, "main");
    assert.equal(where.repo.upstream, null);
    assert.equal(readFileSync(join(state, "session.json"), "utf8"), before, "where must not write");

    assert.equal(cli(repo, "stop").problems[0].code, "no-bookmark");
    const stop = cli(repo, "stop", "--bookmark", "run the drawer tests");
    assert.equal(stop.ok, true);
    assert.deepEqual(stop.wrapUp.done, ["intake form"]);
    assert.deepEqual(stop.wrapUp.notDone, ["cockpit drawer"]);
    assert.equal(stop.wrapUp.parked.length, 1);
    assert.match(readFileSync(join(state, "bookmarks.md"), "utf8"), /· main · run the drawer tests\n$/);
    assert.match(cli(repo, "line"), /^session stopped until 06:00$/);

    const again = cli(repo, "start", "--goal", "next day");
    assert.equal(again.added, false);
    assert.match(again.lastBookmark, /run the drawer tests$/);
    assert.deepEqual(again.leftOpenFromLastSession, ["cockpit drawer"]);
  } finally {
    cleanup();
  }
});

test("a stopped session blocks ship until its pausedUntil time", () => {
  const { repo, state, cleanup } = fixture();
  try {
    cli(repo, "start", "--goal", "g");
    const stop = cli(repo, "stop", "--bookmark", "b");
    const until = new Date(JSON.parse(readFileSync(join(state, "session.json"), "utf8")).pausedUntil);
    assert.equal(stop.ok, true);
    assert.equal(sessionState(state, new Date(until.getTime() - 60_000)).state, "paused");
    assert.equal(sessionState(state, until).state, "running");
    cli(repo, "start", "--goal", "g2");
    assert.equal(sessionState(state).state, "running");

    writeFileSync(join(state, "session.json"), JSON.stringify({ paused: true }));
    assert.equal(sessionState(state).state, "paused", "a pause with no end time stays paused");
    writeFileSync(join(state, "session.json"), "{ half");
    assert.equal(sessionState(state).state, "unreadable");
    assert.equal(cli(repo, "line"), "session.json unreadable");
    const replaced = cli(repo, "start", "--goal", "g3");
    assert.equal(replaced.ok, true);
    assert.equal(replaced.replacedUnreadable, true);
    assert.equal(sessionState(state).state, "running");
  } finally {
    cleanup();
  }
});

test("at night, start needs an override and logs it", () => {
  const now = new Date();
  const minuteAgo = new Date(now.getTime() - 60_000);
  const cutoff = `${String(minuteAgo.getHours()).padStart(2, "0")}:${String(minuteAgo.getMinutes()).padStart(2, "0")}`;
  const { repo, state, cleanup } = fixture(cutoff);
  try {
    const refused = cli(repo, "start", "--goal", "late idea");
    assert.equal(refused.ok, false);
    assert.equal(refused.night, true);
    assert.equal(refused.problems[0].code, "after-cutoff");
    assert.throws(() => readFileSync(join(state, "session.json")), "a refused start writes nothing");

    const parked = cli(repo, "park", "--idea", "late idea");
    assert.equal(parked.ok, true, "park works at night");

    const forced = cli(repo, "start", "--goal", "late idea", "--override");
    assert.equal(forced.ok, true);
    assert.equal(forced.overrideLogged, true);
    assert.equal(JSON.parse(readFileSync(join(state, "session.json"), "utf8")).overrides.length, 1);
  } finally {
    cleanup();
  }
});

test("bad input gives a problem, not a crash", () => {
  const { repo, cleanup } = fixture();
  try {
    assert.equal(cli(repo, "start").problems[0].code, "no-goal");
    assert.equal(cli(repo, "start", "--goal", "g", "--stop", "6pm").problems[0].code, "bad-stop-time");
    assert.equal(cli(repo, "park").problems[0].code, "no-idea");
    assert.equal(cli(repo, "done").problems[0].code, "no-session");
    assert.equal(cli(repo, "stop", "--bookmark", "b").problems[0].code, "no-session");
    assert.equal(cli(repo, "nope").problems[0].code, "bad-command");
    assert.equal(cli(repo, "where").session, null);
    assert.equal(cli(repo, "line"), "no session");
  } finally {
    cleanup();
  }
});

test("a pause ends at pausedUntil, the same as in the ship preflight", () => {
  const stopped = session({ paused: true, pausedUntil: at(6, 0, 22).toISOString() });
  assert.equal(pauseActive(stopped, at(5, 59, 22)), true);
  assert.equal(pauseActive(stopped, at(6, 0, 22)), false);
  assert.equal(statusLine(stopped, at(7, 0, 22), 3), "no session");
  assert.equal(pauseActive(session({ paused: true }), at(7, 0, 22)), true, "no end time: stays paused");
});

test("changed files count renames once, in both status columns", () => {
  const v2 = ["1 .M N... 100644 100644 100644 a b README.md", "2 R. N... 100644 100644 100644 a b R100 new.ts", "old.ts", "2 .R N... 100644 100644 100644 a b R100 z.txt", "a.txt", "? notes.md", ""].join("\0");
  assert.equal(countChanged(v2), 4);
  assert.equal(countChanged(""), 0);
});

test("repo name works for repos, worktrees and submodules", () => {
  assert.equal(repoName("/code/cockpit", "/code/cockpit/.git"), "cockpit");
  assert.equal(repoName("/code/wt/drawer", "/code/cockpit/.git"), "cockpit");
  assert.equal(repoName("/code/sup/mysub", "/code/sup/.git/modules/mysub"), "mysub");
  assert.equal(repoName("/code/x", null), "x");
});

test("a flag value may start with -- unless it is another flag of the script", () => {
  const argv = ["node", "s", "start", "--goal", "--dry-run flag", "--stop", "--override"];
  assert.equal(flagValue(argv, "goal"), "--dry-run flag");
  assert.equal(flagValue(argv, "stop"), "");
  assert.equal(flagValue(argv, "idea"), null);
  assert.equal(flagValue(["start", "--stop"], "stop"), "");
});

test("park --goal frees a WIP slot, start --stop only moves the stop time", () => {
  const { repo, state, cleanup } = fixture(NO_NIGHT, { wipCap: 2 });
  try {
    cli(repo, "start", "--goal", "drawer", "--stop", "23:58");
    cli(repo, "start", "--goal", "intake");
    assert.equal(cli(repo, "start", "--goal", "third").problems[0].code, "wip-full");
    const parked = cli(repo, "park", "--goal", "intake");
    assert.equal(parked.parkedGoal, "intake");
    assert.match(readFileSync(join(state, "inbox.md"), "utf8"), /· intake\n$/);
    assert.equal(cli(repo, "start", "--goal", "third").ok, true);

    const moved = cli(repo, "start", "--stop", "23:59");
    assert.equal(moved.stopMoved, true);
    assert.equal(moved.stopAt, "23:59");
    assert.deepEqual(moved.openGoals, ["drawer", "third"]);
    const same = cli(repo, "start", "--goal", "Drawer");
    assert.equal(same.stopMoved, true, "the same goal again adds nothing");
    assert.equal(same.openGoals.length, 2);
    assert.equal(cli(repo, "start", "--goal", "g", "--stop").problems[0].code, "bad-stop-time");
  } finally {
    cleanup();
  }
});

test("start after a missed stop time writes a new contract", () => {
  const { repo, state, cleanup } = fixture();
  try {
    const old = session({ startedAt: new Date(Date.now() - 4 * 3600e3).toISOString(), stopAt: new Date(Date.now() - 3600e3).toISOString() });
    writeFileSync(join(state, "session.json"), JSON.stringify(old));
    const where = cli(repo, "where");
    assert.equal(where.session.pastStop, true);
    const fresh = cli(repo, "start", "--goal", "evening work");
    assert.equal(fresh.added, false);
    assert.ok(fresh.minutesLeft > 0);
    assert.deepEqual(fresh.leftOpenFromLastSession, ["cockpit drawer"]);
    assert.deepEqual(fresh.openGoals, ["evening work"]);
  } finally {
    cleanup();
  }
});

test("where after stop says stopped, not past stop", () => {
  const { repo, cleanup } = fixture();
  try {
    cli(repo, "start", "--goal", "g");
    cli(repo, "stop", "--bookmark", "b");
    const where = cli(repo, "where");
    assert.equal(where.session.stopped, true);
    assert.equal(where.session.pastStop, false);
    assert.equal(where.session.running, false);
    assert.ok(where.session.pausedUntil);
  } finally {
    cleanup();
  }
});

test("parallel commands lose no goal", async () => {
  const { repo, cleanup } = fixture(NO_NIGHT, { wipCap: 10 });
  try {
    cli(repo, "start", "--goal", "base", "--stop", "23:59");
    const runOne = (goal: string) =>
      new Promise<void>((done, fail) => execFile(process.execPath, [SCRIPT, "start", "--goal", goal, "--repo", repo, "--no-gh"], (e) => (e ? fail(e) : done())));
    await Promise.all(["g1", "g2", "g3", "g4", "g5"].map(runOne));
    assert.equal(cli(repo, "where").session.openGoals.length, 6);
  } finally {
    cleanup();
  }
});

test("start lists the repo's plan files, so a new feature with no plan goes to slice", () => {
  const f = fixture();
  try {
    const first = cli(f.repo, "start", "--goal", "add chatgpt");
    assert.equal(first.ok, true);
    assert.deepEqual(first.plans.files, []);
    assert.equal(first.plans.dir, join(f.state, "plans", basenameOf(f.repo)));
    mkdirSync(first.plans.dir, { recursive: true });
    writeFileSync(join(first.plans.dir, "2026-12-21-chatgpt.md"), "# plan");
    writeFileSync(join(first.plans.dir, "notes.txt"), "not a plan");
    assert.deepEqual(cli(f.repo, "start", "--goal", "add export").plans.files, ["2026-12-21-chatgpt.md"]);
    assert.deepEqual(planFiles(f.state, null), { dir: null, files: [] });
  } finally {
    f.cleanup();
  }
});

function basenameOf(path: string): string {
  return path.split("/").filter(Boolean).at(-1)!;
}

const LOOP_PLAN = `# Loop

## Slices
| # | Title | Files | Est. lines | Tier guess | Depends on | Agent min |
|---|-------|-------|-----------:|------------|------------|----------:|
| 1 | Read the list | plan.ts | 190 | T2 | - | 15 |
| 2 | Write the list | SKILL.md | 40 | T1 | 1 | 6 |
`;

test("next starts the next slice of the repo's plan, and where shows the progress", () => {
  const f = fixture();
  try {
    assert.equal(cli(f.repo, "next", "--branch", "loop-1").problems[0].code, "no-plan");
    const dir = join(f.state, "plans", basenameOf(f.repo));
    mkdirSync(dir, { recursive: true });
    const plan = join(dir, "2026-12-22-loop.md");
    writeFileSync(plan, LOOP_PLAN);
    const noBranch = cli(f.repo, "next");
    assert.deepEqual([noBranch.problems[0].code, noBranch.slice.n], ["no-branch", 1]);
    const first = cli(f.repo, "next", "--branch", "loop-1");
    assert.deepEqual([first.ok, first.slice.n, first.resumed, first.noSession, first.progress.minutesLeft], [true, 1, false, true, 21]);
    assert.match(readFileSync(plan, "utf8"), /- \[~\] 1\. Read the list · est 15 · started .* · branch loop-1/);
    // From main, slice 1 belongs to another branch: "next" without a branch names slice 2.
    assert.equal(cli(f.repo, "next").slice.n, 2);
    execFileSync("git", ["switch", "-q", "-c", "loop-1"], { cwd: f.repo });
    const again = cli(f.repo, "next");
    assert.deepEqual([again.slice.n, again.resumed], [1, true]);
    const where = cli(f.repo, "where").plan;
    assert.deepEqual([where.file, where.done, where.total, where.started.n, where.next.n, where.calibrated], [plan, 0, 2, 1, 2, false]);
    assert.equal(cli(f.repo, "next", "--slice", "2", "--branch", "loop-2").ok, true, "a second slice can start in parallel");
    writeFileSync(plan, "## Progress\n- [x] 1. a · est 5 · actual 3 · #7\n- [x] 2. b · est 4 · actual 2 · #8\n");
    assert.equal(cli(f.repo, "next", "--branch", "loop-3").problems[0].code, "plan-done");
  } finally {
    f.cleanup();
  }
});

test("past the stop time or at night, next needs an override; a started slice still resumes", () => {
  const f = fixture();
  try {
    const dir = join(f.state, "plans", basenameOf(f.repo));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "2026-12-22-loop.md"), LOOP_PLAN);
    const past = { ...session(), stopAt: new Date(Date.now() - 10 * 60_000).toISOString() };
    writeFileSync(join(f.state, "session.json"), JSON.stringify(past));
    assert.equal(cli(f.repo, "next", "--branch", "loop-1").problems[0].code, "past-stop");
    const forced = cli(f.repo, "next", "--branch", "loop-1", "--override");
    assert.deepEqual([forced.ok, forced.overrideLogged], [true, true]);
    assert.equal(JSON.parse(readFileSync(join(f.state, "session.json"), "utf8")).overrides.length, 1);
    execFileSync("git", ["switch", "-q", "-c", "loop-1"], { cwd: f.repo });
    assert.equal(cli(f.repo, "next").resumed, true, "past the stop time, the started slice still resumes");
    writeFileSync(join(f.state, "session.json"), JSON.stringify({ ...past, paused: true, pausedUntil: new Date(Date.now() + 3_600_000).toISOString() }));
    assert.equal(cli(f.repo, "next").problems[0].code, "session-stopped", "after a wrap-up, nothing resumes");
    assert.equal(cli(f.repo, "next", "--slice", "2", "--branch", "loop-2", "--override").problems[0].code, "session-stopped");
    // A session long past its stop time is over: next works as with no session.
    writeFileSync(join(f.state, "session.json"), JSON.stringify({ ...past, stopAt: new Date(Date.now() - 7 * 3_600_000).toISOString() }));
    const stale = cli(f.repo, "next", "--slice", "2", "--branch", "loop-2");
    assert.deepEqual([stale.ok, stale.noSession], [true, true]);
  } finally {
    f.cleanup();
  }
  // A cutoff one minute ago makes it night now, as in the start test.
  const minuteAgo = new Date(Date.now() - 60_000);
  const night = fixture(`${String(minuteAgo.getHours()).padStart(2, "0")}:${String(minuteAgo.getMinutes()).padStart(2, "0")}`);
  try {
    const dir = join(night.state, "plans", basenameOf(night.repo));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "2026-12-22-loop.md"), LOOP_PLAN);
    assert.equal(cli(night.repo, "next", "--branch", "loop-1").problems[0].code, "after-cutoff");
    assert.equal(cli(night.repo, "next", "--branch", "loop-1", "--override").ok, true);
  } finally {
    night.cleanup();
  }
});
