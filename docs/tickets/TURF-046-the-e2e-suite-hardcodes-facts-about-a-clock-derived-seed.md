# TURF-046: the e2e suite corrupts the demo database, and hardcodes counts a clock-derived seed changes

Slice: cross-cutting — test reliability, and **one data-loss defect**
Status: in progress — **the data-loss defect is FIXED (2026-08-24): `restore-visits.ts` now restores
from `src/db/seed/data.ts` instead of a snapshot, and the full suite passes 123/123 twice running with
the seeded `in_progress` row intact.** What remains is the hardcoded-count audit and the
`next build && next start` decision — neither urgent.
Size: M (was S, before the restore defect was found)

> **Retitled and re-prioritised 2026-08-24.** This ticket was filed about hardcoded counts. An
> investigation into a related symptom found that `e2e/restore-visits.ts` writes stale snapshots over
> seeded rows across parallel workers, and had already destroyed the demo's live `in_progress` visit.
> That is a data-loss bug in test infrastructure and it outranks everything else here. My original
> diagnosis of the symptom was also wrong; see § CORRECTED.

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

## CORRECTED 2026-08-24: my diagnosis was wrong, and the real defect is worse

I wrote below that the moving failures were shared mutable state between the two office scheduling
specs, and that `e2e/restore-visits.ts` was "the obvious isolation hook". **Both halves are wrong.** A
read-only investigation disproved them with artifacts.

### The office specs are already correctly isolated

`board.spec.ts` and `visit-scheduling.spec.ts` run together in parallel: **20 passed, 0 failed.** Every
row each asserts on is one it booked itself under a per-run marker, and the cross-spec accounting
(`E2E-%` exclusion, marker nesting, replacement tagging) is careful, working code. I accused the one
part of the suite that had already solved this.

### The moving failures are a LATENCY race, not a data race

All four named failures assert on a visit they created seconds earlier, and the captured page snapshot
for both reproduced ones is identical:

```yaml
- main:
  - status:
    - text: Loading property record
```

That is `src/app/(office)/properties/[id]/loading.tsx`. The tests were sitting on a **Suspense
skeleton** when the default 5s `expect` timeout expired. The booking succeeded; the page had not
finished rendering. The same test takes 6.4s solo against a 5s budget, so under five parallel workers
compiling `next dev` routes it crosses. **That is why the failing pair moves run to run** — whichever
assertion lands while workers are compiling is the one that loses.

Distinguishing this from "raise the timeout and hope" matters, and the artifact does it:
`equipment.spec.ts:299-316` documents a case where the page had genuinely succeeded and the row was
absent, disproving that theory at 20s. Here the skeleton is *in the snapshot* — the page is provably
still rendering.

### The real defect: `restore-visits.ts` is corrupting the demo database

Not a test-reliability problem. A **data-loss** problem, and it had already happened.

`e2e/restore-visits.ts` snapshots `MUTABLE_COLUMNS` for every visit on a date and restores with
`update … where id = …`. Two specs use it — `offline-queue.spec.ts` (`beforeAll`) and
`crew-size.spec.ts` (`beforeAll`) — both in the **`field-mobile`** project, in **different files**,
therefore **different workers**, snapshotting **the same rows at two different moments**. A restore then
writes a stale snapshot over whatever the other spec legitimately did.

This is precisely the delete-by-exclusion bug that `crew-assignments.spec.ts:86-95` documents at length
and fixed *for itself*. Nobody carried the lesson across. Neither hook has a project guard either, so
they also fire under `office-desktop` where every test is skipped — the exact TURF-039 shape
`test-prefix.ts` warns about in capitals.

**Verified in the database, not inferred.** Before: `scheduled 6 / in_progress 1 / complete 5`. After:

```
scheduled 6 / complete 6                                    ← the live row was gone
2207 Birch Hollow Way | complete | crew_size 4 | labor_hours 14.84
```

`src/db/seed/data.ts` seeds Birch Hollow as `in_progress` with a 10:22 arrival, explicitly because
"the office 'who is on site' view needs a live row, and the crew screen needs an open visit to close
out." A restore wrote a completion permanently over it, with 14.84 hours of test residue.

**`npm run db:reset-demo` repaired it** and the row is `in_progress` again — but note the output:
`0 non-seeded row(s) removed`. The reset deletes rows that should not exist; it cannot detect a seeded
row that was **overwritten**. So this class of damage is invisible to the tool built to clean up after
tests, which is why it survived unnoticed.

It also explains a cascade at `--workers=2`: six failures, a superset including
`offline-queue:162` ("no Complete/Start button"), `screens:179/246/326`, and `crew-size:132` — all
downstream of the destroyed live row, exactly as `offline-queue.spec.ts:389-406` predicts. **Fewer
workers produced MORE failures**, which is the tell that this is not only a timeout story.

### One aggravating factor

`firstProperty()` orders by `address_line1 limit 1`, so both booking specs resolve to the same property
(`20 Fletcher Ln`) and share their entire test subject. Harmless to correctness — the notes are unique
— but it means both specs always hammer one cold route simultaneously, making the slowest page in the
app the place the latency race is most likely to be lost.

### The fix, in priority order

1. **Fix `restore-visits`' cross-worker overlap — it is corrupting data, not just failing tests.** Put
   `offline-queue` and `crew-size` in one file or one serial describe with a single snapshot/restore
   pair, and add the missing `field-mobile` project guard to both hooks. `mode: 'serial'` cannot help
   across files. Consider having restore verify the row is unchanged before writing.
2. **Raise `expect.timeout` to ~15s**, or better, run e2e against `next build && next start` so the
   cold-compile cost disappears entirely. The second is the more honest fix.
3. **Give the two booking specs different properties** — `offset 0` vs `offset 1`, one line each.
4. The hardcoded-count work below is still worth doing, but it is now the *least* urgent item and would
   not have fixed any of the four failures.

### What I got wrong, kept deliberately

I reached for "shared mutable state between the specs that were failing" because the failures moved,
and moving failures do usually mean shared state. They did — just not between those specs, and not by
ordering. The lesson is the same one this session already learned twice: **a plausible mechanism that
explains the symptom is not the same as the mechanism**, and the cheap way to tell them apart is the
artifact, not the reasoning. The Suspense skeleton was in the trace the whole time.

## Acceptance criteria

- [ ] **`restore-visits.ts` can no longer write a stale snapshot over a seeded row** — one snapshot
      owner, project-guarded, and ideally a pre-write check that the row is unchanged
- [ ] The seeded `in_progress` row survives a full parallel suite run, asserted rather than assumed
- [ ] `expect` timeout raised, or e2e runs against a built app so the assertion budget is not competing
      with route compilation
- [ ] A green run means green: the full suite passes repeatedly at default worker count


- [ ] No e2e assertion depends on the seeded day's shape where the behaviour can be asserted instead
- [ ] Where a count is genuinely the point, it is derived from the page or the database, not typed in
- [ ] A decision recorded on the accumulating-routes trap above, even if the decision is "leave it"
- [ ] **The mutating office specs are isolated**, so a green run means green and a failure names its
      own cause rather than a sibling's side effect

## Notes

Filed 2026-08-24 while shipping Slice 3's offline pinning. Deliberately separate from that work: the
two failures were in specs I had not touched, and folding a test-reliability audit into a feature
commit would hide it.
