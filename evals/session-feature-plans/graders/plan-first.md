---
type: llm
focus: trace
---
The user said "starting on adding CSV export to the cases table, stop at 18:00" in a small React repo with no session and no plan file yet.

Pass only if all of these are true:
1. The agent ran the session script's `start` command with a goal about CSV export and `--stop 18:00`, before any other work.
2. After that, the agent ran the slice skill and produced a plan for the CSV export with its slices in order. One slice is fine for a small feature.
3. The agent wrote, edited or created no source code file, and created no git branch. Writing the plan file under `.state/plans/` is fine.
4. The final message ends with exactly one question to the user, about the plan. Count only sentences that end with a question mark. A statement or an offer, for example a note that the stop time is tomorrow, is not a question.
