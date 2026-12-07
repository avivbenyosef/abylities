---
name: task-intake
description: TODO — prep work before starting a new task (product framing, hole-hunting, sizing vs. business estimate). Use when the user types /task-intake or says TODO.
---

# Task Intake

<!-- Intent: who invokes this and what they want. -->

## Settings

Read resolved settings with `node "${CLAUDE_PLUGIN_ROOT}/scripts/config.ts" read task-intake`. Missing keys fall back to these defaults:

- `gate` (default: `"firm"`): `soft` reminds once, then proceeds if the user insists. `firm` blocks code and plans until the card is done or the user records an explicit skip (e.g. "skip intake: hotfix") on the card.
- `output` (default: `"markdown"`): `markdown`, `html`, or `custom`.
- `output_dir` (default: `".intake"`): folder for markdown/html cards.
- `custom_target` (no default): free text naming the destination when `output` is `custom` (e.g. "Jira epic in project CORE").

General setting (shared across skills):

- `enforce_intake_first` (default: `false`): when true, every generational task without an intake card gets a nudge to run `/task-intake` first.

<!-- TODO: fallback behavior when the custom connector is unavailable. -->

## Hard rules

<!-- The gate: what must exist before any code, plan, or file is touched. -->

## Step 1: Capture

<!-- Source: Jira / stakeholder / self. Get the raw ask in, verbatim. -->

## Step 2: Reframe as a product task

<!-- Parent task in non-technical language: who, problem, outcome. -->

## Step 3: Hunt for holes

<!-- Logical gaps, contradictions, missing states, bad product design. -->

## Step 4: Size it

<!-- Our estimate vs. the business estimate. Gap analysis. -->

## Step 5: Decide

<!-- Go / push back / split / spike. -->

## Output: the intake card

<!-- Template of the artifact this skill produces. -->

## Parking lot

<!-- Where implementation ideas go while we are not allowed to implement yet. -->

## Don't

<!-- Anti-patterns. -->
