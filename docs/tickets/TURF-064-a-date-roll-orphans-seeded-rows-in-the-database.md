# TURF-064: a date roll orphans seeded rows in the database

**Status:** **done** — 2026-08-27. Self-cleaning seed; the purge is narrow by construction.
**Size:** S
**Filed:** 2026-08-27
**Depends on:** None

## Problem

`TODAY = businessLocalDate()` (`src/db/seed/data.ts`), so every seeded date is derived from the day
the seed RUNS. Run the seed on two different days and you get two different sets of primary keys —
because `seedId('visit', 'hollen-mow-2026-06-17')` and `seedId('visit', 'hollen-mow-2026-06-18')` are
different UUIDv5 values. The seed is an upsert on `id`, and it deletes nothing, so **yesterday's rows
stay**.

Measured on 2026-08-27, after one seed run: **93 visits where the seed defines 71.** 22 orphans, plus
65 orphaned `visit_status_events`.

### Why this is not TURF-062

TURF-062 (done) asserts that `TODAY` has at least one visit in `visitRows`. That is a check on the
seed MODULE, and it passes fine here — the source is self-consistent. What it structurally cannot see
is the DATABASE, where the previous day's rows are still sitting. Two different failures:

| | TURF-062 catches | TURF-064 (this) |
|---|---|---|
| Fails when | the cadence drifts so `TODAY` has no visits | the seed is run on a new day without a reset |
| Visible in | `visitRows` (source) | `visits` (database) |
| Symptom | `/today` renders empty | duplicate rows in historical dates |

### How it actually surfaced, which is the expensive part

It presented as an **e2e failure in an unrelated spec**. `e2e/screens.spec.ts:96` asserts the skipped
visit's reason line on the Hollen property record, and it failed with a Playwright strict-mode
violation: the locator resolved to **2 elements**, both reading `Reason: rain, 1.4" overnight`.

That reads exactly like a UI regression — a component rendering a row twice — and the whole comment
block above the assertion is about previous strict-mode violations from legitimate copy, which makes
the wrong explanation the plausible one. The real cause was two seeded rain-skip rows, one from each
day's `HOLLEN_RAIN_DATE`. Confirmed by `created_at`: one row from 2026-08-26, one from 2026-08-27.

`npm run db:reset-demo` fixes it (it purges anything not in the CURRENT seeded id list, which yesterday's
ids are not) — but nothing tells you to run it, and nothing detects the state.

## What to do

Two options; the first is a check, the second is a fix. **Prefer the second and keep the first.**

### 1. Detect it (the guard)

A count assertion, either in `reset-demo`'s report or as a standalone `db:check-seeded` script:
after a seed, `select count(*) from visits` must equal `visitRows.length`. Same for `properties`,
`customers`, `photos`, `visit_status_events`. A mismatch names the table and says
`run npm run db:reset-demo`.

This is cheap and it turns a two-hour misdiagnosis into one line of output.

### 2. Make the seed self-cleaning (the fix)

Have `db:seed` purge stale seeded rows as part of its run — delete rows whose id is NOT in the
current seeded id list but which LOOK seeded, then upsert. The machinery already exists:
`purgeStrangers` in `src/db/destructive/demo-reset.ts` does exactly this, and
`src/db/destructive/seeded-ids.ts` already computes the current list.

**The hard part, and why this is S and not XS:** the seed is deliberately NON-DESTRUCTIVE
(`src/db/seed/index.ts` header: "a row you added by hand in the UI survives a re-seed"). That
property is load-bearing for a database that doubles as the owner's real one, and it must not be
traded away. So the purge has to be narrow: only rows that are derivable as PREVIOUS-DAY seeded ids,
not "anything unrecognised". One approach is to have the seed record its own `TODAY` in a small
metadata row and purge the id set derived from that value when it differs from the current one.

## Acceptance criteria

- [x] Running `npm run db:seed` twice across a date boundary leaves exactly `visitRows.length` visits
- [x] A hand-created row still survives a re-seed — verified against the real demo database as well as in `integration/stale-anchor-purge.test.ts`
- [x] Verified by simulating the roll: `vi.setSystemTime` plus `vi.resetModules()`, seeding twice into a scratch database. With the fix neutered the test reports **93 visits against 71** — the exact figure measured in production, so it reproduces the original bug rather than approximating it
- [x] `visit_status_events` is cleaned up too, plus `photos`, `visit_crew_assists` and `equipment_daily_logs`
- [x] The seed's own output names each purge line (`stale visits    0 rows`), so a non-zero count is visible in the ordinary run

## How it was actually solved

**No metadata row.** The ticket suggested recording the last anchor date. Unnecessary: `seedId` is a
pure function of `(kind, key)` and every drifting key is a pure function of the anchor, so the ids a
past run WOULD have produced are recomputable from arithmetic alone. `src/db/seed/stale-ids.ts`
regenerates them over a 45-day lookback and subtracts today's set.

**The safety property is structural, not a flag.** `seedId` emits UUIDv5; `gen_random_uuid()` emits
v4. The purge can only ever name a v5 id derived from a past anchor, so a hand-created row is
unreachable by construction — `stale-ids.test.ts` asserts the version nibble on every emitted id.

### Three things found only by running it

1. **`photos.visit_id` is `on delete RESTRICT`** — the only one of four FKs into `visits` that is. A
   stale visit could not be deleted while its photo remained, and the photo's OWN id does not drift
   (its key is the literal `hollen-makeup-long-grass`), so an id-based purge missed it entirely.
   Fixed with `purgeStaleChildren`, which deletes by PARENT id.

2. **`equipment_daily_logs` was keyed `f250:${daysAgo}`** — a *stable id carrying a drifting date*,
   which is worse than either alone. The second run across a boundary tried to move row `f250:6` onto
   a date `f250:5` already held and died on `equipment_daily_logs_equipment_date_unique`. It did not
   merely accumulate; **it broke the seed outright.** Re-keyed to `f250:${logDate}`.

3. **`src/db/seed/index.ts` ran on import**, so the fix could not be tested end to end. Split: the
   logic is now an exported `seed(writer)` and the CLI lives in `src/db/seed/run.ts`. This also
   removes the reason `demo-reset.ts` duplicated the upsert mechanics — recorded there as
   "importing it RUNS it".

## Notes

- **A separate, already-anticipated bug, observed in the same run.** `db:reset-demo` purged 2
  `info_article_images` and restored 0, so the seeded binder images were gone until `db:seed` ran
  again. This is NOT an oversight — `demo-reset.ts:99-110` deliberately deletes every image row
  (a visitor image attached to a *seeded* article cascades from nothing, so a blanket delete was the
  only way to clean it), and the comment states the exit condition verbatim:

  > "If the seed ever DOES own images, this must become a `PURGE_ORDER` entry instead."

  **That condition is now met**: TURF-049 seeded 2 binder images. So the blanket delete is now wrong
  and the table needs to move into `PURGE_ORDER` with its seeded ids, exactly as the comment says.
  Worth its own ticket rather than folding in here, but the two will be run into together because
  `db:reset-demo` is the remedy for this one.
- The R2 objects for orphaned rows are NOT deleted by a raw purge (recorded as trap 8 in
  `docs/session-handoff.md`), so a date roll also orphans objects in the demo bucket. Out of scope
  here, but it is the same root cause and should be noted wherever this lands.
