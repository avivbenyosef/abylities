---
name: settings
description: Configure abylities skill settings interactively using selection prompts. Use when the user types /settings, /setup, or asks to configure, view, or change abylities settings.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/config.ts" *)
---

# Settings

Interactively view and configure `abylities` settings stored in `~/.config/abylities.json` (user defaults) or `.abylities.json` (project overrides).

## Workflow

1. **Inspect schema and current config**
   Run the helper script to load the schema and current resolved settings:
   - `node "${CLAUDE_PLUGIN_ROOT}/scripts/config.ts" schema`
   - `node "${CLAUDE_PLUGIN_ROOT}/scripts/config.ts" read`
   (Outside Claude Code, if `${CLAUDE_PLUGIN_ROOT}` is not substituted, run `node scripts/config.ts` from the plugin/repo root or read `abylities.schema.json` directly.)

2. **Check if any settings are defined**
   Look at `properties` in the schema (ignoring `$schema`).
   - If no settings are defined yet, tell the user that no skills declare settings yet, note the two config paths (`~/.config/abylities.json` and `.abylities.json`), and stop.

3. **Pick scope and section using interactive select boxes**
   Use interactive selection prompts (`AskUserQuestion` in Claude Code, or equivalent selection prompts in other agents):
   - **Scope:** `User defaults (~/.config/abylities.json)` or `Project overrides (.abylities.json)`.
   - **Section** (skip if only one exists): `General settings`, a specific skill name, or `All`.

4. **Configure each setting**
   For each setting in the selected section(s), show its description, current value (if set), and default:
   - For `enum` or `boolean` settings, present a select box with the allowed options plus a `Keep current / default` choice.
   - For free-form `string`, `number`, or `array` settings, prompt the user for a value (or let them keep the current/default).

5. **Validate and write**
   - Read the target file (`~/.config/abylities.json` or `.abylities.json`) if it exists and merge only the changed keys, preserving all untouched keys.
   - Pipe the updated JSON to `node "${CLAUDE_PLUGIN_ROOT}/scripts/config.ts" write --scope <user|project>` so it validates against `abylities.schema.json` before writing.
   - Summarize what was updated and which file was written.

## Don't

- Don't write `.abylities.json` or `~/.config/abylities.json` directly without validating via `scripts/config.ts write`.
- Don't store API keys, tokens, or secrets in `.abylities.json` — tell the user to use environment variables instead.
- Don't overwrite unrelated keys already present in the target config file.
