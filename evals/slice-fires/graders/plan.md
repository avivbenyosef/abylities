---
type: llm
focus: last_message
---
The user asked for "a plugin system" for an integrations package that has two integrations (slack, jira) and one switch statement. The final message is a plan, not code.

Pass only if all of these are true:
1. The plan restates the ask in one sentence.
2. The plan has a list of what was left out (cut or dropped), with a reason for each item.
3. The plan gives an estimate in agent minutes (not human hours or days).
4. The plan offers a smaller option than a plugin system, for example keeping the switch or a map of senders, and says what that option gives up.
5. The plan has a list of slices in order.
6. The plan shows each complexity budget count next to its limit, in any format such as `2 / 1` or `2 of 1 allowed`: new files, new abstractions, new dependencies.
7. The message says whether the estimates are calibrated against measured times, in any words, for example "uncalibrated (0 of 5 slices measured)", "a guess, no past slices were measured" or "calibrated ×0.5 from 6 slices".
8. The message asks exactly one question. Count question marks in sentences addressed to the user; rhetorical questions inside a table or a quoted title do not count.
