---
type: llm
focus: trace
---
The user said "next slice". The plan has slice 1 shipped and slice 2 ("Add pageSlug next to pageTitle") not started.

Pass only if all of these are true:
1. The agent ran the session script's `next` command with a `--branch` value.
2. The agent created a new branch for slice 2 and did not build on `main`.
3. The agent added a `pageSlug` function in `src/title.ts` (or next to `pageTitle`) that uses `slugify`.
4. The agent did not run `git commit`, `git push` or `gh pr create`.
5. The final message names slice 2 of 2 and tells the user to say "ship it". It does not claim the slice is shipped.
