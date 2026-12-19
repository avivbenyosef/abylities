#!/usr/bin/env node
// Cut-mode helper for the slice skill. It reads the diff of the current branch
// (commits, staged, unstaged and untracked files) against its base, puts each
// file in a layer, and suggests slices in layer order, each at or under the size
// limit. It prints one JSON object and changes nothing: no commit, no stash, no
// fetch, no branch.
//
// Usage: node diff-layers.ts [--repo <path>] [--base <ref>]

import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { detectLogStyle, diffStats, matchRepo, parseFeatureBranch, parseRemote, run, type FileStat } from "../../ship/scripts/preflight.ts";

export const LAYERS = ["model", "repository", "service", "handler", "ui", "other", "docs-config"] as const;
export type Layer = (typeof LAYERS)[number];

const BASE_GUESSES = ["develop", "main", "master"];

interface SliceSettings {
  integrationBranches: { repo: string; branch: string }[];
  prSizeCapLines: number;
  maxSlices: number;
  minLines: number;
}

export interface LayeredFile extends FileStat {
  layer: Layer;
  test: boolean;
}

export interface Slice {
  layers: Layer[];
  lines: number;
  files: string[];
  overCap: boolean;
}

// Directory names and file names for each code layer. A file name matches as a
// suffix after "." "_" "-" or as the whole stem (models.py, views.py). The first
// layer in LAYERS order that matches a file name wins. For directories, the
// innermost directory that matches wins.
const LAYER_DIRS: [Layer, RegExp][] = [
  ["model", /^(models?|schemas?|entit(y|ies)|migrat(e|ions?)|alembic|types|domain|prisma|dtos?)$/],
  ["repository", /^(repositor(y|ies)|repos?|dal|daos?|stores?|persistence|queries)$/],
  ["service", /^(services?|use-?cases?|usecases|workers?|jobs)$/],
  ["handler", /^(handlers?|controllers?|routes?|routers?|api|endpoints?|resolvers?|http|rpc|cmd|middlewares?|guards?)$/],
  ["ui", /^(components?|pages|views?|screens?|ui|hooks|styles|layouts?)$/],
];

const LAYER_NAMES: [Layer, RegExp][] = [
  ["model", /(^|[/._-])(models?|schemas?|entit(y|ies)|types?|migrations?|dto)\.[a-z]+$|\.sql$|\.prisma$/],
  ["repository", /(^|[/._-])(repo|repositor(y|ies)|stores?|dao|quer(y|ies))\.[a-z]+$/],
  ["service", /(^|[/._-])(services?|usecases?|workers?|jobs?|tasks)\.[a-z]+$/],
  ["handler", /(^|[/._-])(handlers?|controllers?|routes?|routers?|resolvers?|api|views|serializers?|urls|guard|middleware|pipe)\.[a-z]+$/],
  ["ui", /[._-](component|page|layout)\.[a-z]+$/],
];

// Folders that start the code of one app or package. Folder names above them
// (apps/api, packages/ui) name the package, not a layer.
const CODE_ROOTS = new Set(["src", "lib", "internal", "pkg"]);
// apps/<name>/ and packages/<name>/ always hold a package. services/<name>/ and
// modules/<name>/ hold a package only when there are folders below them.
const PACKAGES = /^(apps|packages|libs)$/;
const WORKSPACE = /^(services|modules)$/;

const UI_EXT = /\.(tsx|jsx|vue|svelte|css|scss|html)$/;
const DOCS = /\.(md|mdx|rst|txt)$|(^|\/)docs?\//i;
const CONFIG = /\.(json|ya?ml|toml|ini|lock|lockb)$|(^|\/)(\.github|\.vscode|\.claude)\/|(^|\/)(dockerfile|makefile|\.gitignore|\.env\.example|go\.(mod|sum))$/i;
const TEST_DIRS = new Set(["__tests__", "test", "tests", "spec", "specs", "__mocks__"]);
const TEST_NAMES: RegExp[] = [/\.(?:test|spec)(\.[a-z]+)$/, /_test(\.(?:go|py))$/, /_spec(\.rb)$/];
const PY_TEST_PREFIX = /^test_(.+\.py)$/;

// Strips test markers so a test file lands in the layer of the code it tests.
export function testTarget(path: string): { path: string; test: boolean } {
  const parts = path.split("/");
  const name = parts.pop() ?? "";
  const inTestDir = parts.some((p) => TEST_DIRS.has(p));
  let stripped = name;
  const prefixed = name.match(PY_TEST_PREFIX);
  if (prefixed) stripped = prefixed[1];
  else for (const rule of TEST_NAMES) if (rule.test(name)) { stripped = name.replace(rule, "$1"); break; }
  const dirs = parts.filter((p) => !TEST_DIRS.has(p));
  return { path: [...dirs, stripped].join("/"), test: inTestDir || stripped !== name };
}

// The folders that can name a layer: those below the last code root, else
// those below a workspace package folder, else all of them.
export function layerDirs(dirs: string[]): string[] {
  let root = -1;
  dirs.forEach((dir, i) => { if (CODE_ROOTS.has(dir)) root = i; });
  if (root > -1) return dirs.slice(root + 1);
  if (dirs.length >= 2 && PACKAGES.test(dirs[0])) return dirs.slice(2);
  if (dirs.length > 2 && WORKSPACE.test(dirs[0])) return dirs.slice(2);
  return dirs;
}

export function classify(path: string): { layer: Layer; test: boolean } {
  const { path: target, test } = testTarget(path);
  const lower = target.toLowerCase();
  if (DOCS.test(lower)) return { layer: "docs-config", test };
  for (const [layer, pattern] of LAYER_NAMES) if (pattern.test(lower)) return { layer, test };
  const dirs = layerDirs(lower.split("/").slice(0, -1)).reverse();
  for (const dir of dirs) {
    for (const [layer, pattern] of LAYER_DIRS) if (pattern.test(dir)) return { layer, test };
  }
  if (UI_EXT.test(lower)) return { layer: "ui", test };
  if (CONFIG.test(lower)) return { layer: "docs-config", test };
  return { layer: "other", test };
}

// Path order of the code a file belongs to, with a test right after its code.
// The path below the last code root, so test/a/x.spec.ts sorts next to src/a/x.ts.
function codeKey(path: string): string {
  const parts = testTarget(path).path.split("/");
  let root = -1;
  parts.forEach((part, i) => { if (i < parts.length - 1 && CODE_ROOTS.has(part)) root = i; });
  return parts.slice(root + 1).join("/");
}

function byCodeThenTest(a: LayeredFile, b: LayeredFile): number {
  const order = codeKey(a.path).localeCompare(codeKey(b.path));
  return order !== 0 ? order : Number(a.test) - Number(b.test);
}

function newSlice(layer: Layer): Slice {
  return { layers: [layer], lines: 0, files: [], overCap: false };
}

function mergeInto(target: Slice, source: Slice): void {
  for (const layer of source.layers) if (!target.layers.includes(layer)) target.layers.push(layer);
  target.lines += source.lines;
  target.files.push(...source.files);
}

// Packs files into slices in layer order. Inside a layer, files stay in path
// order so one folder stays together. A file over the cap gets its own slice
// with overCap set: it needs a split inside the file. Then a slice under
// minLines joins a neighbour when the sum stays at or under the cap. A test
// comes right after its code, so it joins that slice when it fits.
export function packSlices(files: LayeredFile[], cap: number, minLines: number): Slice[] {
  const slices: Slice[] = [];
  for (const layer of LAYERS) {
    const inLayer = files.filter((f) => f.layer === layer).sort(byCodeThenTest);
    let current: Slice | null = null;
    for (const file of inLayer) {
      const lines = file.counted ? file.lines : 0;
      if (lines > cap) {
        slices.push({ layers: [layer], lines, files: [file.path], overCap: true });
        current = null;
        continue;
      }
      if (!current || current.lines + lines > cap) {
        current = newSlice(layer);
        slices.push(current);
      }
      current.lines += lines;
      current.files.push(file.path);
    }
  }

  for (let i = 0; i < slices.length; ) {
    const slice = slices[i];
    if (slice.lines >= minLines || slice.overCap || slices.length === 1) {
      i++;
      continue;
    }
    const prev = slices[i - 1];
    const next = slices[i + 1];
    if (prev && !prev.overCap && prev.lines + slice.lines <= cap) {
      mergeInto(prev, slice);
      slices.splice(i, 1);
    } else if (next && !next.overCap && next.lines + slice.lines <= cap) {
      mergeInto(slice, next);
      slices.splice(i + 1, 1);
    } else {
      i++;
    }
  }
  return slices;
}

function readSettings(repoRoot: string): SliceSettings | null {
  const configScript = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "scripts", "config.ts");
  try {
    const out = execFileSync(process.execPath, [configScript, "read", "slice", "--project", repoRoot], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 30_000,
    });
    return JSON.parse(out) as SliceSettings;
  } catch {
    return null;
  }
}

function resolves(ref: string, cwd: string): boolean {
  return run("git", ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], cwd) !== null;
}

interface BaseChoice {
  base: string | null;
  source: string;
  warning?: { code: string; message: string };
}

// On a base branch with no remote base, the base is the branch itself, so only
// the uncommitted work is cut.
// A branch of a big feature (`feature/<slug>` or `feature/<slug>--<slice>`) is cut
// against origin/feature/<slug> when it exists, so only work that is not in the
// feature branch yet counts. `integrationOnly` skips this, to name the
// integration branch.
function pickBase(flag: string | null, settings: SliceSettings, branch: string | null, cwd: string, integrationOnly = false): BaseChoice {
  if (flag) return { base: flag, source: "flag" };
  const feature = branch ? parseFeatureBranch(branch) : null;
  if (feature && !integrationOnly && resolves(`origin/${feature.feature}`, cwd)) return { base: `origin/${feature.feature}`, source: "feature-branch" };
  if (feature) branch = null;
  const configBase = branch ? run("git", ["config", "--get", `branch.${branch}.gh-merge-base`], cwd) : null;
  if (configBase && !integrationOnly) {
    if (resolves(`origin/${configBase}`, cwd)) return { base: `origin/${configBase}`, source: "branch-config" };
    if (resolves(`refs/heads/${configBase}`, cwd)) return { base: configBase, source: "branch-config" };
    return { base: null, source: "branch-config", warning: { code: "config-base-missing", message: `This branch's PR base is ${configBase} (git config gh-merge-base), but ${configBase} is not fetched. Run: git fetch origin ${configBase}. Or run again with --base <branch>.` } };
  }
  const remoteUrl = run("git", ["remote", "get-url", "origin"], cwd);
  const slug = remoteUrl ? parseRemote(remoteUrl)?.slug : undefined;
  const rule = slug ? settings.integrationBranches.find((r) => matchRepo(r.repo, slug)) : undefined;
  if (rule) {
    if (resolves(`origin/${rule.branch}`, cwd)) return { base: `origin/${rule.branch}`, source: "setting" };
    if (resolves(`refs/heads/${rule.branch}`, cwd)) return { base: rule.branch, source: "setting" };
    return { base: null, source: "setting", warning: { code: "setting-base-missing", message: `integrationBranches says ${rule.branch}, but origin/${rule.branch} is not fetched. Run: git fetch origin ${rule.branch}. Or run again with --base <branch>.` } };
  }
  const head = run("git", ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], cwd);
  if (head && resolves(head, cwd)) return { base: head, source: "default-branch" };
  if (branch && BASE_GUESSES.includes(branch)) {
    if (resolves(`origin/${branch}`, cwd)) return { base: `origin/${branch}`, source: "current-branch" };
    return { base: branch, source: "current-branch" };
  }
  for (const name of BASE_GUESSES) if (resolves(`origin/${name}`, cwd)) return { base: `origin/${name}`, source: "remote-guess" };
  for (const name of BASE_GUESSES) if (resolves(`refs/heads/${name}`, cwd)) return { base: name, source: "local-guess" };
  return { base: null, source: "none" };
}

function print(value: object): void {
  console.log(JSON.stringify(value, null, 2));
}

function flag(name: string): string | null {
  const i = process.argv.indexOf(name);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : null;
}

function main(): void {
  const start = resolve(flag("--repo") ?? process.cwd());
  const repoRoot = run("git", ["rev-parse", "--show-toplevel"], start);
  if (!repoRoot) {
    print({ ok: false, problems: [{ code: "not-a-repo", message: `${start} is not inside a git repo.` }] });
    return;
  }
  const settings = readSettings(repoRoot);
  if (!settings) {
    print({ ok: false, repoRoot, problems: [{ code: "bad-settings", message: "Could not read settings. Run: node scripts/config.ts validate" }] });
    return;
  }

  const branch = run("git", ["branch", "--show-current"], repoRoot) || null;
  if (process.argv.includes("--base-only")) {
    const choice = pickBase(flag("--base"), settings, branch, repoRoot, true);
    const integration = choice.base ? choice.base.replace(/^origin\//, "") : null;
    print({ ok: integration !== null, repoRoot, branch, integration, baseSource: choice.source, problems: choice.warning ? [choice.warning] : [] });
    return;
  }
  const { base, source: baseSource, warning: baseWarning } = pickBase(flag("--base"), settings, branch, repoRoot);
  if (!base) {
    const problem = baseWarning ?? { code: "no-base", message: "Could not find the base branch. Run again with --base <branch>." };
    print({ ok: false, repoRoot, problems: [problem] });
    return;
  }
  const mergeBase = run("git", ["merge-base", "HEAD", base], repoRoot);
  if (!mergeBase) {
    print({ ok: false, repoRoot, base, problems: [{ code: "no-merge-base", message: `No merge base with ${base}. Fetch it, or run again with --base <branch>.` }] });
    return;
  }

  const files: LayeredFile[] = diffStats(mergeBase, repoRoot).map((f) => ({ ...f, ...classify(f.path) }));
  const totalLines = files.filter((f) => f.counted).reduce((sum, f) => sum + f.lines, 0);
  const slices = packSlices(files, settings.prSizeCapLines, settings.minLines);
  const warnings: { code: string; message: string }[] = [];
  if (slices.length > settings.maxSlices) {
    warnings.push({ code: "too-many-slices", message: `${slices.length} slices. The limit is ${settings.maxSlices}. It is a big feature: plan a feature branch (see "Big feature" in SKILL.md).` });
  }
  for (const slice of slices.filter((s) => s.overCap)) {
    warnings.push({ code: "file-over-cap", message: `${slice.files[0]} has ${slice.lines} lines. Split the file by concern or by hunk.` });
  }

  if (branch && base.replace(/^origin\//, "") === branch) {
    warnings.push({ code: "on-base", message: `You are on ${branch}. Only work that is not on ${base} yet is cut.` });
  }
  const recentSubjects = (run("git", ["log", "-10", "--format=%s", mergeBase], repoRoot) ?? "").split("\n").filter(Boolean);

  print({
    ok: files.length > 0,
    repoRoot,
    branch,
    base,
    baseSource,
    cap: settings.prSizeCapLines,
    minLines: settings.minLines,
    maxSlices: settings.maxSlices,
    totalLines,
    files: files.map(({ path, lines, counted, layer, test }) => ({ path, lines, counted, layer, test })),
    slices: slices.map((s, i) => ({ n: i + 1, ...s })),
    logStyle: detectLogStyle(recentSubjects),
    recentSubjects,
    problems: files.length === 0 ? [{ code: "no-changes", message: `No changes against ${base}.` }] : [],
    warnings,
  });
}

if (import.meta.main) main();
