# TURF-078: the demo mows in December

Slice: demo integrity (Slice 1's seed)
Status: done — 2026-12-21
Size: M

## Why

The seed is clock-derived and the public demo resets every night, but today's route was always a
mowing day. On 2026-12-21 a visitor saw both crews mowing in Minnesota in December. The snow features
(depth per push, salt, the no-salt warning, TURF-037's pile restriction) never appeared on the crew
screen, because no snow stop was ever current. For a portfolio piece whose domain claim is "snow is
structurally different", the demo spent four months of the year showing none of it.

## Acceptance criteria

- [x] From Nov 15 to Mar 31 today's route is a plow night: completed pushes with inches per pass and
      salt, one push in progress, pushes ahead, on both crews
- [x] The rest of the year is unchanged. Seed output was captured on five growing-season dates before
      the change and compared after: visits, photos, assignments and logs are byte-identical
- [x] In snow season the 21-week mowing history ends Oct 31 of the season just finished, not on today
- [x] The demo keeps its shape in both seasons: same 74 visits, same keys, same in-progress stop, held
      stop, cross-crew assist, and scheduled materials stop on the no-salt property
- [x] The first seasonal run cleans up what the pre-seasonal seed wrote (production's state), including
      a legacy run earlier the same day
- [x] The e2e suite passes on a winter route, and the three specs that assumed summer now set the
      service type they test explicitly

## Notes

**Keys are shared across seasons, deliberately.** `seasonal(growing, snow)` refuses two specs with
different keys. Ids are UUIDv5 of the key, so seasonal keys would orphan rows twice a year. The seed
upserts, so a stop changes from a mow to a push in place.

**Every snow-season day is a plow night.** A winter route with no storm would hide the same features
the mowing route did. Inches are per pass, and per-push prices follow the ranges stated in `data.ts`.

**What the winter route shows that summer cannot:** the no-salt property's scheduled stop is a
cleanup push, so picking salt there fires the conflict warning by clicking. The pile-restriction
property's completed push has a note saying the crew followed the restriction.

**Two photos change key with the season, not only caption.** Placeholders are rendered from the
caption and never re-uploaded once their key exists, so a winter caption on the summer key would show
the summer picture.

**Found while building it:** the stale-row purge scanned past anchors from yesterday, so rows from a
legacy run earlier the same day survived. It now scans from today, for both cadence formulas, and
`stale-ids.test.ts` pins it (confirmed red with the old loop start). Also, seed tests cannot be run
with the clock frozen in the PAST, because the seed's fixed history rows then sit in the future.
Frozen-clock runs on eight future dates across both season boundaries pass.

**Not done:** equipment assignments do not change with the season (Crew A still holds the 52" mower in
December). That follows the existing rule that an assignment closes only when the machine physically
moves, and is left alone here.
