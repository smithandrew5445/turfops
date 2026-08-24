# TURF-046: the e2e suite hardcodes counts that a clock-derived seed legitimately changes

Slice: cross-cutting — test reliability
Status: todo
Size: S

## Why

`src/db/seed/data.ts` sets `export const TODAY = businessLocalDate()`, so the seeded route is
relative to the day the seed runs. That is deliberate and right — a demo whose current stop is always
"today" is the whole reason the owner can open it any morning and see live work (it was fixed for
exactly that reason: a hardcoded cadence drifted off the current day and `e2e/board.spec.ts` lost the
row it asserts on).

**The consequence nobody accounted for: the SHAPE of the day changes with the weekday.** Different
properties are due on different days, so the number of scheduled stops, completed stops and
actionable rows is not constant. A test that hardcodes one of those counts is testing the calendar.

Found on 2026-08-24, a Monday. `board.spec.ts:132` asserted:

```ts
// The seeded day has 5 scheduled stops plus 1 in_progress = 6 actionable rows.
await expect(triggers).toHaveCount(6)
```

There were 7. Nothing was broken — Monday's route simply has one more stop due than the day the test
was written on. Fixed there by deriving the count from the page and asserting the *invariant* instead
(every non-terminal row has exactly one control, no terminal row has any), which is the claim the
test was always trying to make.

**A second, subtler failure came out of the same fix.** My first derivation filtered rows by
`/Scheduled|In progress/`, but the board renders an in-progress stop as **"On site"**
(`STATUS_LABEL` in `day-board-crews.tsx`). It under-counted by exactly the one in-progress row and
failed identically to the literal it replaced. A derived count is only better than a hardcoded one if
it derives the right thing — worth remembering, because the failure looked like the original bug.

## What to do

Audit the e2e specs for assertions that depend on the seeded day's shape rather than on behaviour, and
convert them. The pattern is: assert the RULE, derive the quantity.

Known and already fixed (for the record, not to redo):
- `board.spec.ts:132` — actionable-row count.

Worth checking:
- Any `toHaveCount(<literal>)` in `board.spec.ts`, `screens.spec.ts`, `crew-size.spec.ts`.
- `screens.spec.ts:95` — passed again once the demo database was reset, but it filters on
  `/Mowing.*skipped/` and would resolve to two elements if the route ever legitimately carried two
  skipped mows. It is one seed change away from the same class of failure.
- Assertions naming a specific property ("1418 Kestrel Ridge Ln is seeded complete") are fine — the seed
  owns that row explicitly — but assertions counting rows around it are not.

## Not to be confused with the other thing that happened the same day

While verifying TURF-042 and Slice 3 I re-ran `npm run db:seed` several times, including across a UTC
date rollover. Because `TODAY` is clock-derived, each run created a NEW day's visits with new derived
ids while the previous day's remained — **92 visits where the seed writes 71**, and two rain-skipped
Ridgeway visits on consecutive days, which broke `screens.spec.ts` with a strict-mode violation on two
matching reason lines.

That is not a test bug and not a seed bug: the seed is idempotent by design *for a given day* and
deliberately never deletes (a row added by hand in the UI must survive a re-seed). `npm run
db:reset-demo` cleaned it up correctly, purging exactly the 21 orphans.

**But it is a trap worth naming:** re-seeding on consecutive days accumulates routes, and the symptom
is a confusing e2e failure rather than an obvious one. Options, none chosen yet:

1. Document it — `db:seed` prints a warning when visits exist for a date other than today's.
2. Have `db:seed` report the row delta so 92-vs-71 is visible in the output.
3. Nothing, and rely on `db:reset-demo`. Defensible: the nightly cron on the deployment runs the reset
   anyway, so this only affects a developer machine.

Option 2 is cheapest and makes the state visible at the moment it is created rather than two days
later inside a Playwright error.

## A second, sharper symptom found 2026-08-24: the failures MOVE

While shipping TURF-047 the full suite failed two office scheduling tests. Stashing every change and
re-running the same two specs on a clean tree also failed two — **but not the same two**:

| Run | Failing |
|---|---|
| With TURF-047's changes | `board.spec.ts:595` (billability), `visit-scheduling.spec.ts:290` (cancel reason) |
| Clean tree | `board.spec.ts:112` (stop links), `visit-scheduling.spec.ts:213` (one-off booking) |

**A failure that moves between runs is not a hardcoded count — it is shared mutable state.** These
specs book, cancel and reschedule visits against the same demo database, so the test that fails is
whichever one ran after a sibling mutated the row it was about to assert on.

That distinction changes the fix. Deriving counts from the page — what this ticket originally proposed
— would **not** have fixed either pair. Test isolation would; `e2e/restore-visits.ts` already exists
and is the obvious hook. The hardcoded counts remain a real problem, just a different one.

**Why this needs a ticket rather than a retry:** two failures that move are indistinguishable from two
real bugs until someone does the stash-and-compare, and the next moving failure may be sitting on top
of a genuine regression. It also means the suite currently cannot answer "did I break anything",
which is the only question it exists to answer.

## Acceptance criteria

- [ ] No e2e assertion depends on the seeded day's shape where the behaviour can be asserted instead
- [ ] Where a count is genuinely the point, it is derived from the page or the database, not typed in
- [ ] A decision recorded on the accumulating-routes trap above, even if the decision is "leave it"
- [ ] **The mutating office specs are isolated**, so a green run means green and a failure names its
      own cause rather than a sibling's side effect

## Notes

Filed 2026-08-24 while shipping Slice 3's offline pinning. Deliberately separate from that work: the
two failures were in specs I had not touched, and folding a test-reliability audit into a feature
commit would hide it.
