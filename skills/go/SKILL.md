---
name: go
description: Aviv is handing the current task to Claude — build it, don't ask. Use when he types /go, or says "go", "you take it", "ship it", "go ahead", "you do it" — including as an answer to a who-writes-this picker.
---

# Go

Aviv handed this one over. He's not looking for a conversation about it.

## Do

- Build it. Complete and working, not a sketch.
- No picker, no "want me to also...", no confirming the thing he just confirmed.
- Follow the house rules in CLAUDE.md — layer boundaries, explicit errors, keep existing nil checks.
- Leave a runnable check behind if the logic is non-trivial.

## Report back

Short. What you did, anything he should know, in a few lines. Not a tour.

If you hit a genuine fork — two valid designs, real tradeoff, wrong pick is expensive to undo — that's the one time to stop and ask. Handing off execution isn't handing off architecture.

## Scope

This task only. Next one goes back to the normal protocol.
