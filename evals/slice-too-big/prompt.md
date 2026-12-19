---
tags: [slice]
runs: 1
max_turns: 20
allowed_tools: [Skill, Read, Glob, Grep, Write]
expected_outcome: The slice skill cuts a 900-line uncommitted diff into 4 or more slices under 200 lines, in layer order, and changes nothing in git. Run with --scaffold --allow-tools Bash.
---
this is too big, split it into PRs
