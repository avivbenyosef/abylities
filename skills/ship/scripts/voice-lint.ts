#!/usr/bin/env node
// Voice lint for commit and PR text. It finds the agent tells that reviewers
// notice, and checks the parts that the bundled voice requires in a PR body.
// Errors exit 1. Warnings print but exit 0.
//
// Usage:
//   node voice-lint.ts --kind pr --title "<title>" --body-file <path> [--jira PROJ-123] [--style conventional|sentence] [--ban word,word]
//   node voice-lint.ts --kind commit --title "<subject>" [--style conventional|sentence] [--ban word,word]

import { readFileSync } from "node:fs";

export interface Finding {
  level: "error" | "warning";
  rule: string;
  line: number;
  message: string;
}

export interface LintInput {
  kind: "pr" | "commit";
  title: string;
  body: string;
  jiraKey: string | null;
  style: "conventional" | "sentence" | "unknown";
  bannedWords?: string[];
}

const TITLE_MAX = 72;
const CONVENTIONAL = /^[a-z]+(\([^)A-Z]+\))?!?: [a-z0-9`"']/;
const HYPE = /\b(seamless(ly)?|robust|comprehensive|leverag(e|es|ing)|delv(e|es|ing)|game[- ]changer|supercharg\w*|effortless(ly)?)\b/i;

function titleFindings(input: LintInput): Finding[] {
  const findings: Finding[] = [];
  const { title } = input;
  if (title.includes("—")) findings.push({ level: "error", rule: "em-dash", line: 0, message: "The title has an em dash." });
  if (title.length > TITLE_MAX) findings.push({ level: "warning", rule: "title-length", line: 0, message: `The title has ${title.length} characters. Aim for about 60.` });
  if (input.style === "conventional" && !CONVENTIONAL.test(title)) {
    findings.push({ level: "error", rule: "title-style", line: 0, message: "Use lowercase type(scope): and a lowercase start, as the repo does." });
  }
  if (input.jiraKey && !title.endsWith(`(${input.jiraKey})`)) {
    findings.push({ level: "error", rule: "jira-key", line: 0, message: `End the title with (${input.jiraKey}).` });
  }
  return findings;
}

function isHeading(line: string): boolean {
  return /^#{1,6}\s/.test(line);
}

// Marks each line that sits inside a fenced code block (``` or ~~~), fences included.
export function fencedLines(lines: string[]): boolean[] {
  let fence: string | null = null;
  return lines.map((line) => {
    const marker = line.trim().match(/^(`{3,}|~{3,})/)?.[1];
    if (fence === null && marker) {
      fence = marker[0];
      return true;
    }
    if (fence !== null && marker?.[0] === fence) {
      fence = null;
      return true;
    }
    return fence !== null;
  });
}

function withoutInlineCode(line: string): string {
  return line.replace(/`[^`]*`/g, "");
}

function bodyFindings(input: LintInput): Finding[] {
  const findings: Finding[] = [];
  const lines = input.body.split("\n");
  const fenced = fencedLines(lines);
  const isProseHeading = (i: number): boolean => !fenced[i] && isHeading(lines[i]);
  const firstText = lines.find((l) => l.trim() !== "") ?? "";

  if (/^this (pr|pull request)\b/i.test(firstText.trim())) {
    findings.push({ level: "error", rule: "this-pr-opener", line: lines.indexOf(firstText) + 1, message: 'Do not open with "This PR". Say what changed for the user.' });
  }
  if (isHeading(firstText)) {
    findings.push({ level: "error", rule: "heading-first", line: lines.indexOf(firstText) + 1, message: "Open with 1 to 3 short paragraphs, not a heading." });
  }

  lines.forEach((raw, i) => {
    const n = i + 1;
    if (fenced[i]) return;
    const line = withoutInlineCode(raw);
    if (line.includes("—")) findings.push({ level: "error", rule: "em-dash", line: n, message: "Em dash. Use a period, a colon or a comma." });
    if (/\bDone in `?[0-9a-f]{7,40}`?/.test(raw)) findings.push({ level: "error", rule: "done-in-sha", line: n, message: 'Remove the "Done in <sha>" phrase.' });
    if (HYPE.test(line)) findings.push({ level: "warning", rule: "hype", line: n, message: `Hype word "${line.match(HYPE)?.[0]}". Name the outcome instead.` });
    if (!isHeading(raw)) return;
    const nextIndex = lines.findIndex((l, j) => j > i && l.trim() !== "");
    if (nextIndex === -1 || isProseHeading(nextIndex)) findings.push({ level: "error", rule: "empty-heading", line: n, message: "Empty heading. Remove it or write under it." });
  });

  if (input.kind !== "pr") return findings;

  const headings = lines.filter((_, i) => isProseHeading(i)).map((l) => l.replace(/^#+\s*/, "").trim().toLowerCase());
  if (!headings.includes("tested")) findings.push({ level: "error", rule: "tested-section", line: 0, message: 'Add a "Tested" section: what ran, with results.' });
  if (!headings.includes("not verified")) findings.push({ level: "error", rule: "not-verified-section", line: 0, message: 'Add a "Not verified" section, even if it says "Nothing".' });
  return findings;
}

function bannedFindings(input: LintInput): Finding[] {
  const words = (input.bannedWords ?? []).filter(Boolean);
  if (words.length === 0) return [];
  const escaped = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const banned = new RegExp(`\\b(${escaped.join("|")})\\b`, "i");
  const findings: Finding[] = [];
  const found = input.title.match(banned)?.[1];
  if (found) findings.push({ level: "error", rule: "banned-word", line: 0, message: `Do not use the word "${found}".` });
  const lines = input.body.split("\n");
  const fenced = fencedLines(lines);
  lines.forEach((line, i) => {
    const word = fenced[i] ? undefined : withoutInlineCode(line).match(banned)?.[1];
    if (word) findings.push({ level: "error", rule: "banned-word", line: i + 1, message: `Do not use the word "${word}".` });
  });
  return findings;
}

export function lint(input: LintInput): Finding[] {
  return [...titleFindings(input), ...bodyFindings(input), ...bannedFindings(input)];
}

function flag(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? (process.argv[i + 1] ?? null) : null;
}

function main(): void {
  const kind = flag("kind");
  const title = flag("title");
  if ((kind !== "pr" && kind !== "commit") || title === null) {
    console.error("Usage: voice-lint.ts --kind pr|commit --title <text> [--body-file <path>] [--jira <key>] [--style conventional|sentence] [--ban word,word]");
    process.exit(2);
  }
  const bodyFile = flag("body-file");
  const style = flag("style");
  const findings = lint({
    kind,
    title,
    body: bodyFile ? readFileSync(bodyFile, "utf8") : "",
    jiraKey: flag("jira"),
    style: style === "conventional" || style === "sentence" ? style : "unknown",
    bannedWords: (flag("ban") ?? "").split(",").map((w) => w.trim()).filter(Boolean),
  });

  for (const f of findings) console.log(`${f.level} ${f.rule} ${f.line > 0 ? `line ${f.line}` : "title"}: ${f.message}`);
  const errors = findings.filter((f) => f.level === "error").length;
  console.log(errors === 0 ? "voice-lint: pass" : `voice-lint: ${errors} error(s)`);
  process.exit(errors === 0 ? 0 : 1);
}

if (import.meta.main) main();
