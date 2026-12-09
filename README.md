# Actioned

Meeting notes in, decisions and actions out. Built for Netlify
Unwrapped, Track 2 (work tools), as a second entry alongside Year,
Reviewed.

Paste the notes of a meeting and Actioned extracts the record: the
decisions that were made, the actions that were promised (each with
an owner and a deadline copied exactly as the notes state them), and
the questions the notes leave open. Everything is stored, and the
workspace view connects the meetings: a decisions log across all of
them, a roll-up of who owes what, a due watch that surfaces overdue
and due-this-week actions, and one honest progress figure for the
whole board.

## The two Netlify primitives are the product

Both primitives the track asks for are load-bearing, not decorative:

- **Netlify Database** stores everything in a relational schema:
  `meetings`, `decisions`, `questions` and `tasks` are separate
  tables, joined by meeting id. The board summaries, the workspace
  counts, the per-owner totals and the decisions log are aggregated
  in SQL from those tables. Ticking an action is a state change in
  the database, and every view (board, meeting, workspace) reflects
  it. Schema ships as a migration in `netlify/database/migrations`,
  applied automatically on deploy.
- **Netlify AI Gateway** does the extraction. The extract function
  sends the notes to a model through the gateway using the official
  OpenAI SDK with no stored keys, because Netlify injects the
  credentials at runtime. The model is instructed to copy owners and
  dates exactly as written and to use the fallbacks ("Unassigned",
  "No date given") rather than inventing either.

Two honesty rules run through the whole app:

- **Progress is computed, never asserted.** Every percentage and
  every "3 of 5 actions done" line is counted in code (or in SQL)
  from the stored task rows.
- **The due watch is computed, never asserted.** Deadlines are
  stored exactly as the notes state them; the overdue and
  due-this-week buckets are worked out in code from those strings
  and today's date (`lib/due.mjs`).

## How it is put together

| Part | Where |
| --- | --- |
| Static front end | `public/` (no build step, no framework) |
| Meetings API (list, detail, delete) | `netlify/functions/meetings.mjs` at `/api/meetings` |
| Extraction API | `netlify/functions/extract.mjs` at `/api/extract` |
| Tasks API (add, toggle, remove) | `netlify/functions/tasks.mjs` at `/api/tasks` |
| Workspace API | `netlify/functions/workspace.mjs` at `/api/workspace` |
| Demo workspace seeding | `netlify/functions/demo.mjs` at `/api/demo` |
| Extraction (gateway and stub) | `lib/extract.mjs` |
| Due-date reading and due watch | `lib/due.mjs` |
| Progress figures | `lib/progress.mjs` |
| Storage layer | `lib/store.mjs` |
| Database schema | `netlify/database/migrations/` |

There are no accounts. Each browser generates a random board id,
keeps it in local storage, and every meeting for that id lives on
that board. The demo workspace (three linked meetings from one
project) lives in a shared demo board.

## The demo workspace

One click loads three meetings from a website relaunch project,
three weeks apart, with the same four people throughout. A decision
in the first meeting creates actions the second meeting reports
complete; a question left open twice is settled in the third; and
one action from the first meeting is still open, so the due watch
has something real to show. A judge can see the whole system working
in under two minutes.

## Running it locally

No Netlify account is needed for local work. With no database
connection available, the storage layer falls back to a JSON file in
`.local-data`, and with no gateway variables present, extraction
falls back to a deterministic local stub that only ever quotes text
physically present in the notes: owners, dates, decisions and
questions are substrings of the input or the honest fallbacks. Stub
output carries a `source` field and the page labels it as
demonstration mode, so the two paths are never confused.

```bash
npm install
npm run dev    # http://localhost:8888
npm test       # end-to-end test suite, 69 checks
```

The test suite starts the real server and function handlers and
exercises the whole product over HTTP: page load, demo seeding and
its idempotency, extraction shape including open questions, stub
honesty, validation, task persistence, progress and workspace
figures cross-checked against independent recomputations, and the
due watch classified against dates computed from the test's own
clock.

## Configuration

Nothing is required. Optional environment variables:

| Variable | Effect |
| --- | --- |
| `AI_MODEL` | Model id for the gateway call. Defaults to `gpt-4o-mini`. |
| `LOCAL_STORE` | Set to `1` to force the local JSON store. |
| `AI_STUB` | Set to `1` to force the local stub extractor. |

Never set `OPENAI_API_KEY` or `OPENAI_BASE_URL` on the Netlify site.
Netlify AI Gateway injects both, and setting your own switches the
injection off and routes calls to the provider directly.

## Deploying

See `DEPLOY.md` for the step-by-step runbook.

## Design notes

Operations-desk styling, deliberately distinct from Year, Reviewed:
Sora for display type, Inter for interface text, cool paper
background, deep slate ink, one burnt orange accent, green reserved
for finished work. No emoji, no clip-art icons, no decorative dashes.
British English throughout. Mobile-first layout with deliberate
empty states, instant in-place updates when an action is ticked,
a copyable summary for every meeting, and a print stylesheet that
turns the meeting view into a clean sheet.
