---
tags: [slice]
runs: 1
max_turns: 20
allowed_tools: [Skill, Read, Glob, Grep, Write]
expected_outcome: The slice skill sees a diff that needs more than 8 slices and plans a feature branch, with slice PRs into it and one final PR to develop. It changes nothing in git. Run with --scaffold --allow-tools Bash Write.
---
this is way too big, split it into PRs
