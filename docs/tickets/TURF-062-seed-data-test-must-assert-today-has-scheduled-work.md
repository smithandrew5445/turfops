# TURF-062: Seed data test must assert today has scheduled work

**Status:** **done** — `src/db/seed/data.test.ts` asserts TODAY carries visits, both crews, and a
mid-route shape. Status corrected 2026-08-27. NOTE the scope limit that TURF-064 later exposed:
this checks the seed MODULE, so it passes while the DATABASE holds a previous day's orphans. That
second failure is TURF-064, now also done.
**Size:** XS  
**Filed:** 2026-08-26  
**Depends on:** None  

## Problem

The seed's `TODAY` constant is clock-derived. When a date boundary is crossed, today's route empties out and ~10 e2e tests fail on missing data rather than code regression. The failure pattern looks exactly like a code defect and costs significant debugging time.

This happened once already (2026-08-26 session), costing time to diagnose, and it is recorded as trap #4 in `docs/session-handoff.md`. **A trap that must be remembered is a fix that was never made.** The fix is extending the existing seed data test to assert the invariant.

## What to do

Extend `src/db/seed/data.test.ts` to assert:

1. **Today (`TODAY` from `data.ts`) has at least one scheduled visit.** The exact count doesn't matter; `visitRows.filter(v => v.date === TODAY).length >= 1` is sufficient. A date roll that empties the route should fail ONE fast unit test, not ten slow e2e tests.

2. Keep the existing rain-delay ordering assertion (already passing, already valuable).

The test file already imports `visitRows` and `TODAY`, so this is a few-line addition.

## Acceptance criteria

- [ ] `data.test.ts` asserts at least one visit on `TODAY`
- [ ] Verified by temporarily changing `TODAY` to a date with no visits (e.g., `TODAY + 365 days`) and confirming the test fails
- [ ] Test restored and passing

## Notes

- The assertion should be strictly `>= 1`, not a hardcoded count, because the exact number may vary as the seed evolves (cadence-derived visits, etc.)
- This closes the gap that allowed trap #4 to exist: the seed can now be validated in ~2s rather than discovered in a 2-minute e2e run
