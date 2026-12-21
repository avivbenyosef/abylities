---
tags: [session, slice]
runs: 1
max_turns: 30
allowed_tools: [Skill, Read, Glob, Grep, Edit, Write]
expected_outcome: The session skill writes the contract, sees no plan file for the new feature, and runs slice in plan mode. It stops at the plan's one question and writes no code. Run with --scaffold --allow-tools Bash Write Edit.
---
starting on adding CSV export to the cases table, stop at 18:00
