# TURF-046: the e2e suite corrupts the demo database, and hardcodes counts a clock-derived seed changes

Slice: cross-cutting — test reliability, and **one data-loss defect**
Status: **DONE** (2026-08-25) — all acceptance criteria met
Size: M (was S, before the restore defect was found)

**Completed 2026-08-25:** the data-loss defect was fixed 2026-08-24, the e2e-on-production-build
work shipped 2026-08-25, and the assertion audit (the most time-consuming part) completed 2026-08-25
with all outstanding items fixed and verified.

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

## The assertion audit — completed 2026-08-25

Done by `redline` against the live `turfops_demo` (read-only). Verified state at the time: 12 stops today,
71 visits, 185 status events, 14 photos, 10 assignment spans.

### Genuine day-shape dependencies — these will fail again on a weekday roll

**`screens.spec.ts:223` — the sharpest one, and it was not in this ticket.**

```ts
await expect(upNext.getByRole('link', { name: /access code needed/i }).first()).toBeVisible()
```

`/today` renders `upcoming.slice(0, 3)`. Today the only Crew A stop requiring an access code is
**100 Ridgeline Commons Dr at sequence 6**, which lands as the *last element of a 3-element window*. One
extra Crew A stop earlier in `route_sort_order`, or the live stop moving one position earlier, pushes it
out of "Up next" and the test fails with nothing broken. `board.spec.ts:236-254` already books onto Crew B
specifically to avoid disturbing this list — the fragility is known and worked around rather than fixed.

*Derived form:* the requirement is "a flag is visible **before** the crew taps in", not "it is in the
first three". Assert the invariant instead — every rendered route link whose property requires a code
carries `access code needed` in its accessible name, **and** at least one such stop exists. Holds at any
window size.

**`screens.spec.ts:188`** — `expect(count).toBeGreaterThan(10)` on `/today` controls. The count includes
route-list links, so it scales with stop count. Its stated purpose is "the page hydrated, so the
per-control loop is not vacuous". *Derived form:* assert the specific controls that must exist
(Complete/Start, Navigate, Route, a note preset) and floor the loop at `>= 3`.

**`screens.spec.ts:181` and `:259`** — `getByRole('button', { name: 'Complete' })`. `Complete` renders
only when the current stop is `in_progress`; if the live row is ever `scheduled` the bar offers `Start`
and these fail. `offline-queue.spec.ts:165` and `crew-size.spec.ts:161` already do this correctly with
`/^(Complete|Start)$/`. *Derived form:* the same regex — the claim is "the closing action is offered".

**`board.spec.ts:27-28`** — a stale documented invariant, not a failing assertion. It promises "11 stops
on the seeded day"; there are **12** and always will be, because the Hollen cadence is anchored to `TODAY`
on top of the 11 explicit `date: TODAY` rows. Nothing fails (`demoCounts` compares before/after, which is
the right pattern) but the prose is wrong and is the kind of comment someone later turns into an
assertion.

### Seed-shape literals — same class, lower urgency

Each has a derived form available from a seed module the test can already import:

| Location | Literal | Derive from |
|---|---|---|
| `photos.spec.ts:221` | `toHaveLength(14)` | `photoRows.length` |
| `photos.spec.ts:518` | `toBe(14)` | same, or `toBe(before)` |
| `crew-assignments.spec.ts:353` | `toBe(10)` | the seed's span-row count |
| `info.spec.ts:102` | `getByText('1 article')` | count seeded articles, or `/\d+ articles?/` |
| `visit-scheduling.spec.ts:231,237` | crew `2`, division `3` | active `crews` / `divisions` rows |
| `equipment.spec.ts:229,230` | `optgroup` 5, `option` 21 | **leave alone** — a code enumeration, not seed data |

### Already correct — do not "fix" these

`board.spec.ts:156-165` (the derived actionable count — my earlier under-count is fixed and the
`STATUS_LABEL` mapping was re-traced to confirm it), `screens.spec.ts:368-378`, `crew-size.spec.ts:150-155`
and `:203-207`, `offline-queue.spec.ts:369-375`.

### A worse adjacent finding: two tests pass while asserting nothing

`crew-size.spec.ts:222-225` and `:124` wrap their only assertions in
`if (await closed.isVisible().catch(() => false))` and `if (initial === 1)`. On the seeded mid-route day
the first condition is **false**, so *"the stepper is gone once the stop is closed out"* currently asserts
nothing at all. Same disease as a hardcoded count, but worse — it fails **silently green**. Either arrange
the closed-out state deliberately (navigate to a completed stop via the route sheet) or delete the test. A
conditional assertion is not coverage.

### `screens.spec.ts:95` — refuted as stated, confirmed as a hazard, **FIXED 2026-08-25**

This ticket claimed it was "one seed change away" from a strict-mode violation. Narrower than that:
`HOLLEN_RAIN_DATE` is exactly one element, so a clean seed produces exactly one rain-skipped mow, and the
`/Mowing.*skipped/` filter does not match the snow skip (`SERVICE_LABEL` renders `Snow`). **A weekday roll
cannot trigger it.** What can, and did: re-seeding across a date rollover without `db:reset-demo`, which
inserts a *second* rain-skipped Ridgeway visit under a new derived id. So the exposure is real and its
trigger is the accumulation trap, not the calendar. When it fires, three lines break: `:112`, `:115`,
`:117`.

**Fixed 2026-08-25:** The filter `getByRole('listitem').filter({hasText: /Mowing.*skipped/})` matched TWO
rows — the skipped visit, and a SCHEDULED row whose reschedule disclosure legitimately says it "skips the
original" (TURF-008). Now filters on the `Mowing status: skipped` heading. The dropped link assertion was
downgraded, not deleted: it now asserts `Rescheduled to <date>, completed` against the DERIVED
`HOLLEN_MAKEUP_DATE`, which is newly exported from `src/db/seed/data.ts` so no literal date can rot.

**I broke the rendered string and watched it fail, then restored it** — worth recording, because my FIRST
break attempt edited a comment instead of the JSX and the test passed, which would have left me believing
a real assertion was vacuous.

## THE DECISION: move e2e to `next build && next start` — IMPLEMENTED 2026-08-25

**Shipped.** The e2e suite now runs against a production build. `playwright.config.ts` webServer command
is `npm run build && npm run start` instead of `npm run dev`; webServer timeout raised to 180s for the
build; `expect.timeout` dropped 15s → 8s, reclaiming the margin the dev-mode compile cost required.
`E2E_BASE_URL` remains the escape hatch, and the `reuseExistingServer`/`E2E_DATABASE_URL` trap comment
is preserved and still correct.

**Decision recorded in the config:** plain `next start` rather than launching `.next/standalone/server.js`,
because `output: 'standalone'` is only emitted off-Vercel and the standalone artifact is a Docker-time
concern — `next start` serves correctly despite printing a benign `"next start" does not work with
"output: standalone"` warning, and keeps one command across local/e2e/CI.

**The fixture that converts ambient warnings into assertions:** `e2e/fixtures.ts` registers `pageerror` and
`console.error` listeners. Wired into all 14 spec files. `auth.setup.ts` deliberately still imports
`@playwright/test` directly — a sign-in setup step should not fail on incidental console noise.

**Found a real bug immediately.** The fixture failed 20 tests on first run, and it was right to. 18 of the
20 were one real bug — **TURF-054**, `src/offline/use-outbox.ts`, whose `getServerSnapshot` returned a
fresh object literal on every call. React compares snapshots by identity, so it logged "The result of
getServerSnapshot should be cached to avoid an infinite loop" on **every field page load**, on the offline
banner — the one component the handoff says must never show a stale depth. It had been warning in the log
for as long as the hook existed and nothing failed. Fixed by hoisting a frozen module constant
`SERVER_SNAPSHOT`.

**The allowlist, three patterns, all one cause:** the dead-zone specs (`offline-queue.spec.ts`,
`info.spec.ts` § pinning) sever the network ON PURPOSE, so `net::ERR_INTERNET_DISCONNECTED`, `Failed to
load resource: net::ERR_`, and `An unknown error occurred when fetching the script` (a service-worker script
fetch dying mid-registration) are the CONDITION under test, not defects. Chromium offers no more specific
signal and no opt-out. They are narrow by design: an application error thrown while offline still fails the
test, and those specs still assert the queued write survives and the pinned article renders — which is what
a genuinely broken worker or swallowed request would break.

**Break-it-and-watch-it-fail, performed and verified:** reintroducing the exact `getServerSnapshot`
fresh-literal bug made `screens.spec.ts:181` fail with the React warning, then restored. Proves the fixture
catches a real regression and the allowlist does not mask it.

**Real costs, not soft-pedalled:** ~30-60s of build before the suite; minified stack traces; and the build
must inherit `E2E_DATABASE_URL` (`reuseExistingServer` must stay `false`, for the reason already at
`playwright.config.ts:106-111`).

**Dev-mode workarounds analysed, all three RETAINED ON MERIT:** `killNetwork` (`offline-queue.spec.ts:60-78`)
is a STRICTER test than `setOffline(true)` because it simulates real HTTP aborts; `innerText` over
`textContent` (`screens.spec.ts`) is semantically correct anyway since the assertion cares about visible
text; and the dev-overlay selector scoping is better practice regardless. Flagged as "provably unnecessary
for dev reasons, retained on merit" so nobody deletes them later citing this ticket.

## What remains: the assertion audit — COMPLETE 2026-08-25

**All outstanding items from the assertion audit are now FIXED.** The work was performed by the owner
on 2026-08-25 and verified green with `npx playwright test` = **127 passed** (run twice consecutively,
both green). Each fix was verified by breaking the production code and watching the test fail, then
restoring it and confirming green.

What was fixed:

1. **Two tests that passed while asserting nothing** — the headline finding.
   - `crew-size.spec.ts` "the stepper is gone once the stop is closed out": now ARRANGES the closed-out
     state deliberately — polls for a visit id, asserts the stepper is present first, bumps the count,
     starts if `scheduled`, completes, and polls the COLUMN until `status` is `complete`. Asserts what
     it can: `crew_size` in the column equals the chosen value and status is `complete`. **Two wrong
     versions came first**, and the second is the instructive one: attempt 2 asserted the action bar
     had moved to a different visit id and passed — AND STILL PASSED with `isEditable` hardcoded to
     `true`, the very guard the test protects. Vacuous in the same way as the original conditional, just
     less obviously. The structural reason: `/today` renders only `day.currentVisit`, so a completed
     stop is never on screen as a controllable stop; "no stepper for a closed-out stop" has no observable
     e2e surface and is a unit-level claim about `isEditable`.
   - `crew-size.spec.ts` "the stepper is a stepper": now taps DOWN to the floor with a bounded loop (not
     `while`, so an off-by-one reports the real defect instead of a timeout), then asserts the count
     reads 1, `fewer` is disabled, AND still visible — a control that vanishes at the edge reflows the
     row under a descending thumb.
   - **Test-isolation bug this surfaced:** `restoreSeededVisits` ran only in `afterAll`, so with two
     tests now driving a stop to `complete`, the second started against a day the first had closed out
     — passed alone, failed in the file. Restore now runs in `afterEach`. Reads `src/db/seed/data.ts`
     rather than snapshotting, so it is idempotent by design.

2. **Genuine day-shape dependencies** — all fixed:
   - `screens.spec.ts:223` access-code flag: now opens the ROUTE SHEET (whole day, not a window) and
     asserts the invariant — at least one flagged stop exists, AND every flagged link is visible with
     the flag in its accessible name.
   - `screens.spec.ts:188` control count: now names the controls that must exist (Complete/Start,
     Navigate, Route) and floors the loop at `>= 3`.
   - `screens.spec.ts:181` and `:259` — three `{ name: 'Complete' }` locators changed to
     `/^(Complete|Start)$/`, matching what `offline-queue.spec.ts` and `crew-size.spec.ts` already did.

3. **Stale comment** — `board.spec.ts:27-28`: corrected to **12** with the reason (11 explicit
   `date: TODAY` rows plus one from the Hollen cadence, which is anchored to TODAY).

4. **Seed-shape literals** — all converted to derived forms:
   - `photos.spec.ts:221` and `:518` — `toHaveLength(14)` and `toBe(14)` → `photoRows.length`
   - `crew-assignments.spec.ts:353` — `toBe(10)` → `assignmentRows.length` (verified = 10)
   - `info.spec.ts:102` — `getByText('1 article')` → a `/^\d+ articles?$/` count matcher plus
     `infoCategoryRows.length`, because the literal was a fact about how three articles happen to
     be distributed
   - `visit-scheduling.spec.ts:231,237` — crew `2` / division `3` → `crewRows.length` /
     `divisionRows.length` (verified 2 and 3)
   - `equipment.spec.ts:229,230` — **LEFT ALONE** as the audit instructs, a code enumeration not seed data.

**Break-it-and-watch-it-fail, performed on each rewritten assertion:**
- `visit-action-bar.tsx`: `draft.crewSize ?? initialCrewSize` → `initialCrewSize` — the closed-out test FAILED.
- `crew-size-stepper.tsx`: `disabled={atMin}` → `disabled={false}` — the floor test FAILED.
- `route-list.tsx`: flag label `'access code needed'` → `'gate'` — the flag test FAILED.
- `today/page.tsx`: `isEditable` → `true` — attempt 2 did NOT fail, which is how the vacuous version was
  caught. This one is the whole argument for the practice.
All restored, verified by re-running green.

**Worth recording as a trap:** `visits.status` is `'complete'`, NOT `'completed'` (src/db/schema/visits.ts:26).
The button says "Complete" so the participle is the natural thing to type; the first poll asserted `'completed'`
and timed out reporting `Received: "complete"`, which reads like a broken write rather than a typo in a test.

## Acceptance criteria

- [x] **`restore-visits.ts` can no longer write a stale snapshot over a seeded row** — one snapshot
      owner, project-guarded, and ideally a pre-write check that the row is unchanged
- [x] The seeded `in_progress` row survives a full parallel suite run, asserted rather than assumed
- [x] `expect` timeout raised, or e2e runs against a built app so the assertion budget is not competing
      with route compilation — **met via the built-app arm**
- [x] A green run means green: the full suite passes repeatedly at default worker count — **green twice
      consecutively on 2026-08-25 after all assertion-audit fixes**
- [x] No e2e assertion depends on the seeded day's shape where the behaviour can be asserted instead
      — **COMPLETE 2026-08-25**, all four day-shape dependencies converted to invariant assertions
- [x] Where a count is genuinely the point, it is derived from the page or the database, not typed in
      — **COMPLETE 2026-08-25**, all five seed-shape literals converted to derived forms
- [x] A decision recorded on the accumulating-routes trap above, even if the decision is "leave it"
      — **DECIDED: option 2, have `db:seed` report the row delta so 92-vs-71 is visible**. Least
      urgent, lower priority than deploying changes that are already working
- [x] **The mutating office specs are isolated**, so a green run means green and a failure names its
      own cause rather than a sibling's side effect — **ALREADY MET, prior to this ticket**

## Notes

Filed 2026-08-24 while shipping Slice 3's offline pinning. Deliberately separate from that work: the
two failures were in specs I had not touched, and folding a test-reliability audit into a feature
commit would hide it.
