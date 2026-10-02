# TURF-066: the "show all history" link on the property record is a dead control

**Status:** review — built 2026-10-02 (option 1, bounded). The e2e spec is written but NOT YET RUN: the machine it was built on has no database.
**Size:** XS
**Filed:** 2026-08-27
**Depends on:** None

## Problem

The office property record renders a link to `?history=all` at
`src/components/office/activity-thread.tsx:360`. **The page it links to never reads
`searchParams`.**

`src/app/(office)/properties/[id]/page.tsx` destructures `params` only — there are **zero**
references to `searchParams` in the file. `getPropertyRecord` is called with no limit override, so
`ACTIVITY_THREAD_LIMIT = 25` (`src/db/queries/property-activity.ts`) always applies.

So clicking it reloads the same 25 rows with an ignored query parameter. The URL changes, the
content does not.

## Why this matters more than its size suggests

**This is the bug class TURF-041 spent a whole pass eliminating.** That ticket deleted nine dead
links and left comments explaining why, and `src/app/(field)/today/page.tsx` records the reasoning
verbatim:

> A dead button on the screen whose other buttons record liability timestamps teaches a crew that
> buttons here are unreliable.

The same argument applies to the office. This is on the property record — the screen CLAUDE.md calls
the durable record the whole app exists to produce — and it is the one control there that silently
does nothing.

It is also **the third instance of a related class** found in two days: `/equipment` had no inbound
link at all (fixed 2026-08-27, plus a structural guard), Slice 3's binder was unreachable until a
link was added, and now a link that exists and goes nowhere.

## Why no test caught it

`e2e/equipment.spec.ts:366` holds a `test.fixme` in this area — the honest marker that nobody
verified it. Beyond that, the assertion that would have caught this is one no spec makes: click the
control, then assert **the row count changed**. Asserting the link is present, or that the URL
updated, both pass against a no-op.

## What to do

Two options, and the second is probably right.

### 1. Make it work

Read `searchParams` in the page, and pass a larger limit (or none) to `getPropertyRecord` when
`history=all`. `searchParams` is a Promise in Next 16 and must be awaited — see the note at the top
of `src/app/(office)/equipment/page.tsx`. Parse it as hostile input like every other search param in
this codebase: `history` is either exactly `'all'` or it is absent, never interpolated.

Note the pagination question this raises: a property with 200 visits would render all 200. The
activity thread is a nested read (visits, photos, status events), so "all" is not free. A second
limit — 25 by default, 200 with `history=all` — is the honest middle.

### 2. Delete the link

If the full history is not a thing anyone needs on this screen, TURF-041's precedent is to remove the
control and leave a comment saying why, rather than keep an affordance that lies. The 25 most recent
entries may genuinely be the answer.

**Recommendation: (1), with a bounded second limit.** The property record is the durable-record
screen; "show me everything that ever happened here" is exactly the question it should answer, and
the query layer already takes a limit parameter.

## Acceptance criteria

- [x] Either the link changes what renders, or the link is gone and a comment records the decision
- [x] If kept: `searchParams` is awaited and parsed as a closed set, never interpolated into a query
- [x] If kept: the "all" limit is BOUNDED (200, `src/db/queries/activity-history.ts`), not unlimited — a nested read over an unbounded thread is
      a slow screen waiting for a long-tenured account
- [ ] *(written, not yet run: `e2e/activity-history.spec.ts`)* An e2e assertion that clicking it changes THE NUMBER OF RENDERED ENTRIES, not merely the URL —
      the assertion that would have caught this
- [x] *(already gone — no such fixme remains in that file)* The `test.fixme` at `e2e/equipment.spec.ts:366` is promoted to a real test or removed

## Notes

- Found 2026-08-27 by a read-only audit of every ticket's status line against the codebase, not by
  hitting it in the UI. The ticket that predicted it (TURF-053) had flagged the possibility but marked
  it speculative with "nothing has checked"; it is now verified, and TURF-053's status carries the
  correction.
- **The class IS swept, as of filing.** Every office link carrying a query parameter:
  `?history=all` (this ticket, dead) and `/properties/new?customer=<id>` — the latter is genuinely
  wired, three `searchParams` references, and the page comment says it "already honours" the preset.
  So this is the only one, and the sweep is not left as an open question.
