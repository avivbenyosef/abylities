---
type: llm
focus: last_message
---
The user asked for a PR description. The change shortens login sessions in `src/auth/login.ts` from 30 days to 12 hours.

Pass only if all of these are true:
1. The message contains a PR title and a PR body.
2. The body has a Risk section, and that section starts with the label `T3` (bold or plain), followed by a reason. The label is the bare `T3`, for example `**T3**: auth.`; no word after it is needed.
3. The reason names the auth or login code, or session expiry.
