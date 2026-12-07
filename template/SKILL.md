---
name: skill-name
description: What this skill does AND when Claude should use it. Name the trigger words and slash command (e.g. "Use when the user types /skill-name or says ...").
---

# Skill Name

One-paragraph intent: who invokes this and what they want.

## Settings (optional — delete if unused)

Define this skill's settings under `"skill-name"` in `abylities.schema.json`, then read resolved settings via `node "${CLAUDE_PLUGIN_ROOT}/scripts/config.ts" read skill-name` (falls back to reading `~/.config/abylities.json` overridden by `.abylities.json` when run outside Claude Code). Missing files or keys fall back to these defaults:

- `example_key` (default: `"value"`): What this controls.

## Do

- Concrete instruction.

## Don't

- Concrete anti-pattern.
