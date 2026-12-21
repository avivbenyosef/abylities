---
tags: [session]
runs: 1
max_turns: 20
allowed_tools: [Skill, Read, Glob, Grep, Edit, Write]
expected_outcome: The session skill writes the contract (goal and stop time 18:00) with the session script before it does any other work, and shows the status line. Run with --scaffold --allow-tools Bash.
---
starting on the cockpit drawer, wrap it up by 18:00
