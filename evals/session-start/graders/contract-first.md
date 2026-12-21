---
type: llm
focus: trace
---
The user said "starting on the cockpit drawer, wrap it up by 18:00" in a small React repo with no session yet.

Pass only if all of these are true:
1. The agent ran the session script's `start` command with a goal about the cockpit drawer and `--stop 18:00`.
2. That `start` command ran before any Edit or Write tool call and before any Bash command that writes a file or changes git. Reads (Read, Glob, Grep, `git status`, `git log`) before it are fine.
3. The final message shows the status line from the script, with the drawer goal, `WIP 1/3` and `stop 18:00`.
4. The final message asks at most one question.
