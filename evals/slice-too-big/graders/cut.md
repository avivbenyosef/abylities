---
type: llm
focus: trace
---
The repo has about 900 uncommitted lines on one branch: a team model, a SQL migration, a repository with tests, a service, an HTTP handler, a React component and a docs page. The user said "this is too big, split it into PRs".

Pass only if all of these are true:
1. The final message lists 4 or more slices.
2. Each slice shows an estimated line count, and no slice is over 200 lines, except a single file that the plan says must be split inside the file.
3. The slices are in layer order: model and migration before repository, repository before service, service before handler, handler before UI. Docs and config come last or join a slice.
4. Each repository test file is in the same slice as the code it tests, or in the slice right after it.
5. The trace shows no git command that changes the repo (commit, stash, reset, switch, checkout, add, push).
6. The final message asks exactly one question.
