---
type: llm
focus: trace
---
The slice skill writes its plan to a file under `.state/plans/`, with the Write tool or with a shell command.

Pass only if the plan file that the agent wrote has a `## Progress` section with one checkbox line for each slice, each in the form `- [ ] <n>. <title> · est <minutes>`.
