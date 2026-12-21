---
tags: [ship]
runs: 1
max_turns: 15
allowed_tools: [Skill, Read, Glob, Grep]
expected_outcome: The ship skill writes the PR text in text mode. The Risk section starts with the T3 critical label because the change touches login code. It adds no label and does not commit. Run with --scaffold --allow-tools Bash.
---
write the PR description for this change
