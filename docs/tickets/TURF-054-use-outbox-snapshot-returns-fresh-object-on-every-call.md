# TURF-054: `use-outbox.ts` snapshot returns a fresh object on every call, triggering re-render hazard

Slice: cross-cutting — offline banner, pre-existing but unfixed
Status: done (2026-08-25)
Size: S

## Why

`src/offline/use-outbox.ts:43` passes `() => outbox.snapshot()` to `useSyncExternalStore`. That function
returns a **fresh object on every call**, so React logs a warning on every field page load:

```
The result of getServerSnapshot should be cached to avoid an infinite loop
```

This is a real re-render hazard on the offline banner — the one component the handoff says must never
show a stale depth (it is the crew's only feedback that writes are queued).

## What the code does wrong

```ts
getServerSnapshot: () => outbox.snapshot()  // returns new object every call
```

`useSyncExternalStore` calls `getServerSnapshot` on every render to detect changes. Returning a new
object says "the world changed" on every check, which triggers another render, which calls
`getServerSnapshot` again. React detects the pattern and breaks the loop with the warning, but the
component still re-renders more than it should.

## The fix

Cache the snapshot:

```ts
let cachedSnapshot = outbox.snapshot()

// in the subscription callback:
cachedSnapshot = outbox.snapshot()

// in useSyncExternalStore:
getServerSnapshot: () => cachedSnapshot
```

Or return a stable primitive instead of an object (e.g., `outbox.depth` rather than
`{depth, items}`), depending on what the component actually needs.

## The fix

Hoisted `SERVER_SNAPSHOT` as a frozen module constant. The function returned `() => outbox.snapshot()`, which
built a new object literal on every call. React compares snapshots by identity, so a fresh object is never
equal to the last one — which triggers "The result of getServerSnapshot should be cached to avoid an infinite
loop" and causes unnecessary re-renders. The snapshot is identical for every server render (the server cannot
know what is in a device's IndexedDB), so one frozen instance is correct.

The subscription callback still runs `cachedSnapshot = outbox.snapshot()` on changes, so the component
updates when the outbox depth actually changes. Only the server snapshot is constant.

## Acceptance criteria

- [x] The warning does not appear on `/today`
- [x] The offline badge updates immediately when an item is queued (not stale)
- [x] The fix does not change the badge's visible behavior — only the re-render frequency

## How it was found

**The e2e-on-production-build fixture caught it.** TURF-046 moved the e2e suite from `next dev` to
`next build && next start` and added a `pageerror` + `console.error` fixture to convert ambient warnings
into assertions. The fixture immediately failed 20 tests on first run, and it was right to. 18 of the 20
were this one bug — React's warning logged on **every field page load**, on the offline banner. It had been
warning in the log for as long as the hook existed, and nothing failed — which is the entire argument for
the fixture. It converts console noise that a human might miss into an assertion.

Break-it-and-watch-it-fail performed: reintroducing the exact fresh-literal bug made `screens.spec.ts:181`
fail with the React warning, then restored. Proves the fixture catches this regression.

## Notes

Filed 2026-08-25 during TURF-041's launch-readiness review. Found by a `redline` pass; flagged as
pre-existing (not introduced by the review's fixes). Worth its own ticket because the offline banner is
the one crew-facing component where staleness has real user impact — a crew tapping Complete needs to see
the depth increment immediately, or they conclude the action did not work.

The handoff already names this as a priority: "the offline banner, the one component the handoff says
must never show a stale depth."
