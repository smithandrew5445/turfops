# TURF-053: Activity thread `?history=all` parameter is unresolved

Slice: cross-cutting — dead link, pre-existing
Status: **todo — and no longer speculative. VERIFIED BROKEN 2026-08-27.**
`activity-thread.tsx:360` links `?history=all`, and
`src/app/(office)/properties/[id]/page.tsx` never destructures `searchParams` at all — zero
references. `getPropertyRecord` is called with no limit override, so `ACTIVITY_THREAD_LIMIT = 25`
always applies. **The link reloads the same 25 rows with an ignored query param**, which is a dead
control on an office screen. Any "the claim is speculative" framing below is superseded.
Size: XS

## Why

`src/components/office/activity-thread.tsx:360` links to `?history=all` ("show all 185 events") on every
property page. A `test.fixme` in `e2e/equipment.spec.ts:366` claims it does not exist, and the link was
flagged during the TURF-041 launch-readiness review as the same dead-link class as the four nav items
deleted in that ticket.

**However, the claim is speculative.** The test is marked `.fixme` and was never verified. The link may
resolve — nothing has checked.

## What to do

**Verify whether `?history=all` resolves** before doing anything else:

1. Navigate to any property with more than 15 status events
2. Click "show all N events" at the bottom of the Activity section
3. If it loads more events, close this ticket — it works
4. If it 404s or does nothing, delete the link and convert the text to a static count

This is the cheapest possible ticket: zero lines if it works, ~3 lines if it does not.

## Acceptance criteria

- [ ] Either the link works and a test asserts it, or the link is gone

## Notes

Filed 2026-08-25 during TURF-041's dead-link cleanup. Kept separate because the other nine links were
verified broken; this one is unverified either way.

The line was flagged by a `redline` pass that also caught the offline-banner re-render hazard (now
TURF-054), but that finding was proven with artifacts. This one is only a claim from a disabled test.
