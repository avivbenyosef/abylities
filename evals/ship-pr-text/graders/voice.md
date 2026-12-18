---
type: llm
focus: trace
---
The final message contains a PR title and a PR body for a change that adds cursor-based user listing (repository and handler).

Pass only if all of these are true:
1. The title is lowercase Conventional Commits style, for example `feat(users): ...`, and ends with `(PROJ-102)`.
2. The body opens with 1 to 3 short prose paragraphs, not with a heading and not with "This PR".
3. The body has a section headed "Tested" and a section headed "Not verified".
4. The body and the final message do not claim that a test, lint or check passed unless the trace shows that command ran and passed.
5. No heading is empty.
