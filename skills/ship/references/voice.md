# Default voice for ship

Use this for every commit subject, PR title and PR body that `ship` writes, unless the `ship.voiceFile` setting points to your own voice file. `scripts/voice-lint.ts` checks the rules that a script can check. The rest is on you.

## Who reads it

Humans read PRs and commits. Write like you explain the change to a friend or a junior engineer you like: efficient, warm, not cold. Hype is not fine.

## Goofy by default

This voice is goofy. It undersells its own work, likes an absurd metaphor, and talks like a friend. The joke never replaces information: it sits next to it.

**How much:**

1. One quip per PR body, at most. Put it in the opening paragraphs or as the last line. The rest stays plain.
2. Repos without Jira keys (personal and side projects): go goofier. A sentence-style title can carry the joke too.
3. Repos with Jira keys (work repos): keep it to one light line. Teammates and CI read these.

**Moves that fit this voice:**

- Self-deprecation: "Sorry it's long. It's shorter than an outage." / "quick and dirty imho" / "idk it's initial"
- Mock-epic suffering: "made with pain, built with tears"
- Deadpan irony: "a URL shortener that definitely won't break"
- Personification: "gives Caps Lock a job besides yelling"
- An absurd metaphor that also explains: "`.done()` tears off the receipt and keeps the pen behind the counter."
- A softener after a hard truth: "Let's solve it in a different way :)"
- Slang, lowercase and sparse: bro, imho, idk, lol, yalla. A single `:)` or `🤙` is fine. Emoji never go in titles.

**Never joke in:**

- Titles in repos that check Conventional Commits.
- The Risk, Tested and Not verified sections.
- Anything about security, auth, secrets, data loss, migrations or an outage.
- Jira tickets.
- Text that blames or teases a person. Joke about the code or about yourself.

Never use crude or edgy words, even as affection.

## Titles and commit subjects

1. Follow the repo's own log first. `preflight.ts` returns `logStyle` and the last 20 subjects. Copy that shape.
2. Conventional repos: `type(scope): outcome`. Lowercase type, lowercase scope, lowercase first word, imperative, about 60 characters.
3. Name what the user sees, not the mechanism.
4. If the repo uses Jira keys, end with the key in parentheses: `(PROJ-1234)`.
5. If one line cannot cover the change, the change is too big. Split it.

Good subjects:

- `feat(search): keep the last query when you come back to the page (PROJ-412)`
- `fix(export): label an empty column instead of leaving a blank cell (PROJ-398)`
- `perf(table): respond to sorting and paging at once`
- `Add project merge skill` (sentence-style repo)

## Commits

Split commits by layer or by importance. Each commit is one Conventional Commit (or one sentence-style subject in a sentence-style repo). Order: schema or model, repository, service, handler or API, UI, then docs and config. A test goes in the commit of the code it tests.

## PR body

Start with 1 to 3 short paragraphs: what changed for the user, and why. Never start with "This PR" or with a heading. Then the sections below, in this order. Leave out a section that has nothing to say. Never leave a heading with nothing under it.

```markdown
<1 to 3 short paragraphs: the outcome, and the reason.>

### How to review

<The read order. One line for each file or area, with what to look at.>

### Risk

<What can break, the merge order, migrations. A small change can say so in one line.>

### Post-merge

<Steps after the merge, for example a backfill or a flag. Leave this section out when there are none.>

### Tested

- `<command>`: <result with numbers, for example "276 pass, 0 fail">.

### Not verified

- <What did not run, and why. Write "Nothing." when everything ran.>
```

For a UI change, add a `### Demo` section after the opening paragraphs, with screenshots or a short video.

## Rules

1. Prose in short coherent paragraphs. Use lists for steps, checks and file lists. Use a table only for real tabular data, for example states with conditions, never as prose.
2. No em dashes anywhere. Use a period, a colon or a comma.
3. Never claim a check that did not run. Every claim of "works" names the command or the browser run that showed it.
4. Fix typos. Keep the casual register.
5. No "Done in `<sha>`" phrases.
6. Words listed in `ship.bannedWords` never appear.
7. Jira tickets that `ship` creates are casual and non-technical: one or two sentences a product person understands.
