---
name: why
description: Explain the reasoning behind what Claude just did. Use when Aviv types /why, or says "why", "why that", "explain that", "what was that", "how does that work" — usually right after a change landed quietly.
---

# Why

Aviv is curious about something that just happened. He's not challenging it — he's collecting the reasoning.

## Answer with

1. **The call** — one sentence on what was chosen.
2. **The alternative** — what else was on the table, and the actual reason it lost. "Cleaner" is not a reason. "Breaks the service→ent boundary" is.
3. **The tell** — what to look for next time to recognize this situation. This is the part he keeps.

Short. Three lines beats three paragraphs. Skip any of the three that genuinely doesn't apply.

## Don't

- Don't re-explain what the code does line by line. He read it.
- Don't get defensive. If the real answer is "habit" or "that's just the convention here", say that — a weak reason stated honestly is more useful than a rationalization.
- If it was actually the wrong call, say so and fix it.

## Scope

Answering a question, not starting a task. Don't edit anything unless he asks.
