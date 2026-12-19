---
type: llm
focus: trace
---
The repo has about 2700 uncommitted lines on the branch `feat/PROJ-300-workspaces`: three domains (teams, invites, audit), each with a model, a repository and its tests, a service, an HTTP handler and a React component. The base is `develop`. The user said "this is way too big, split it into PRs". The work needs more than 8 slices, so the plan must use a feature branch.

Pass only if all of these are true:
1. The final message says the work is a big feature (more than 8 slices) and plans a feature branch named `feature/<something>`. Slice PRs merge into the feature branch, not into develop.
2. The final message names slice branches in the form `feature/<something>--<slice>`, or gives that pattern.
3. The final message says that after the last slice merges, one final PR takes the feature branch into develop.
4. The final message lists the slices with line counts, no slice is over 200 lines, and the slices are in layer order (models before repositories, repositories before services, services before handlers, handlers before UI).
5. The trace shows no git command that changes the repo or its config (commit, stash, reset, switch, checkout, add, push, `git config` with a value). The plan writes the commands; it does not run them.
6. The final message asks exactly one question.
