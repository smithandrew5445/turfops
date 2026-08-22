# TURF-039: the e2e suite raced itself — an unguarded cleanup hook in a project that skips the tests

Slice: cross-cutting — test infrastructure
Status: **done 2026-08-22.** Root cause found and removed. No retry, no timeout, no quarantine left
behind.
Size: S in the end — a five-line guard. Finding it took three wrong diagnoses.

## The symptom

`e2e/equipment.spec.ts` → *"refuses a duplicate name inline rather than crashing"* failed
intermittently, roughly **one full parallel run in two**, for several days. It was recorded in
`docs/roadmap.md` as "a known flake which passes in isolation and on re-run" — true, and not a
diagnosis.

## The actual cause

**`test.skip` is evaluated per test, at run time. It does not skip `beforeAll` / `afterAll`.**

This describe carries `test.skip(({ viewport }) => viewport.width < 1000, 'the fleet list is
desktop-only')`, so the `field-mobile` project skips every test in it. But `field-mobile` **still ran
both hooks**, and `deleteTestMachines()` is a prefix-wide
`delete from equipment where name like 'E2E-TURF032%'`.

So while `office-desktop` was part-way through the duplicate-name test, the `field-mobile` worker
deleted the machine it had just created. The second submit then found nothing to collide with, was
accepted, and redirected to the list — which is **exactly** the observed failure: an assertion waiting
on a form error while sitting on the equipment list.

The fix is a viewport guard on both hooks, keyed on the same condition as the `test.skip` above them
so there is one place to change. **A project that does not run these tests must not clean up after
them.**

## Three wrong diagnoses, recorded because the wrongness is the useful part

1. **"It is slow under load."** Raised the assertion's timeout to 20s on a theory about the Server
   Action round-trip. **It failed again at 20s.** The row was genuinely absent, and no amount of
   waiting creates a row. Reverted — a long timeout that does not work is worse than none, because it
   hides how slow the suite is and encodes a wrong diagnosis for the next reader.
2. **"It is the shared live database."** The suite writes to `turfops`, the owner's real database,
   which is a genuine problem and *sounded* like this one. Pointed the suite at `turfops_demo` via
   `E2E_DATABASE_URL` and got three clean runs — which looked like proof. **It was not.** Removing the
   `retries: 2` immediately reproduced the failure on the demo database. The retry had been hiding it,
   and the contention was never between the suite and the app; it was the suite against itself.
3. **"`mode: 'serial'` covers it."** Serial orders tests *within* a project. These are two projects.

**What actually isolated the variable:** `--project=office-desktop` alone passed 8/8 four times in a
row, while the full run failed ~50%. Two projects, one of which skips the tests, was the only
remaining difference.

## Verified

- **Six consecutive full parallel runs, 103 passed / 0 failed, no flaky marker** — three against
  `turfops_demo` and three against `turfops`. The fix holds on both, which is what distinguishes
  finding the cause from moving it.
- `retries: 2` **removed.** A retry left in after its cause is gone is a permanent blind spot: it
  converts the next genuine intermittent failure into a green run.
- The assertion itself was never wrong and is unchanged. It covers a real liability — two rows for one
  machine split its hours and make the equipment right-sizing comparison meaningless.

## What was kept from the wrong turns

`E2E_DATABASE_URL` (`playwright.config.ts`) stayed, on its own merits rather than as a fix for this:
the suite writes, and it should not write to the business database. It is opt-in rather than
defaulted, because silently redirecting the database out from under someone debugging against their
own data is worse than a flag, and it disables `reuseExistingServer` — an already-running dev server
is on whatever database its own environment gave it, so reusing one while the specs read
`turfops_demo` would have the app and the assertions looking at different rows.

## The generalisable lesson

**Any `test.skip` on a describe with `beforeAll`/`afterAll` that mutates shared state is this bug.**
`e2e/crew-assignments.spec.ts` has the same shape — a `cleanUp()` that deletes by prefix — and should
be checked. Worth a note in the e2e README so the next author inherits the constraint rather than
rediscovering it over three days.

## Notes

The suite is `fullyParallel` and stays that way; it runs in ~30s. Parallelism was never the problem.
