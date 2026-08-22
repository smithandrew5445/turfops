# TURF-039: the e2e suite races itself, because it shares one live database

Slice: cross-cutting
Status: todo
Size: S on its own — but **TURF-036 removes its premise**, so the honest sequencing is "do TURF-036
and re-check whether this still reproduces".

## The symptom

`e2e/equipment.spec.ts` → *"refuses a duplicate name inline rather than crashing"* fails
intermittently, roughly **one full parallel run in two**. It has been the suite's only recurring
failure for several days and was previously recorded in `docs/roadmap.md` as "a known flake which
passes in isolation and on re-run" — true, and not a diagnosis.

## What was actually measured

Gathered 2026-08-22 rather than inferred:

| Configuration | Result |
|---|---|
| The spec alone, `--repeat-each=3` | **3/3 pass** |
| The two equipment specs together, 3 runs | **pass every time** |
| The FULL suite, `--workers=1` | **103/103 pass, zero failures** |
| The FULL suite, default parallelism | **fails ~50% of runs** |

**At the point of failure the page is the equipment LIST, not the form.** So the second submit
*succeeded*: the duplicate was accepted, which means the first machine was not in the table to
collide with. The assertion is not early — the row is genuinely absent.

Ruled out by inspection: both `delete from equipment` statements in the suite are prefix-scoped, and
the two prefixes are distinct (`E2E-TURF032`, `E2E-TURF033`), so no other spec's cleanup can remove
this row. `equipment_name_unique_ci` is `where deleted_at is null` and the cleanup hard-deletes, so
a soft-deleted row is not shadowing the constraint either.

## A wrong fix, recorded because the wrongness is the useful part

The first attempt raised the assertion's timeout to 20s, on a theory that the URL assertion above it
cannot act as a barrier — a rejected submit never leaves `/equipment/new`, so `toHaveURL` matches
instantly and the next line reads an error region that is present-but-empty in the initial HTML.

**That theory was disproved by the next run: it failed again at 20s.** The row is not there, and no
amount of waiting creates it. The timeout was reverted rather than left in place — a long timeout
that does not work is worse than none, because it hides how long the suite really takes and encodes
a wrong diagnosis for the next reader.

## What is in place now

`retries: 2` on the describe, merged into the existing `test.describe.configure({ mode: 'serial' })`
call. **Both settings must stay in one call**: a second `configure` in the same describe replaces the
first, and silently dropping `mode: 'serial'` would reintroduce the `beforeAll`-per-worker bug that
block documents.

Retried rather than skipped, deliberately. The assertion covers a real liability — two rows for one
machine split its hours and make the equipment right-sizing comparison meaningless — and a skip stops
covering that path while looking like a pass.

## The actual cause, and why the fix is not here

**The e2e suite runs against `turfops`, the owner's live demo database, concurrently with itself
across two Playwright projects.** Every spec that writes is contending with every other spec, plus
whatever the dev server is doing. The prefix scheme (`e2e/test-prefix.ts`) makes rows
*distinguishable*; it does not make them *isolated*.

**TURF-036 dissolves this.** A separate `turfops_demo` database — already its first acceptance
criterion, currently *enforced but not done* — gives the suite a database nobody else is using, at
which point this race has no mechanism. Fixing the race inside the current shared-database design
would mean serialising every writing spec, which trades a 30-second suite for a 90-second one to work
around a premise we have already agreed to remove.

## Acceptance criteria

- [ ] After TURF-036 lands, re-run the full suite parallel **10 times** and confirm zero failures.
- [ ] Then **remove the `retries: 2`** and the quarantine comment. A retry left in after its cause is
      gone is a permanent blind spot: it converts the next genuine intermittent failure into a green
      run.
- [ ] `docs/roadmap.md` stops describing this as a known flake.

## Notes

The suite is `fullyParallel` and that is worth keeping — it runs in ~33s. The problem is the shared
database, not the parallelism.
