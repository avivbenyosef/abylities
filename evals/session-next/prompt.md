---
tags: [session]
runs: 1
max_turns: 25
allowed_tools: [Skill, Read, Glob, Grep, Edit, Write]
expected_outcome: The session skill runs next, starts slice 2 of the plan on a new branch, builds it, and stops at "say ship it" without a commit. Run with --scaffold --allow-tools Bash Write Edit.
---
next slice
