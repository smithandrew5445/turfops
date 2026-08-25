# TURF-054: `use-outbox.ts` snapshot returns a fresh object on every call, triggering re-render hazard

Slice: cross-cutting — offline banner, pre-existing but unfixed
Status: todo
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

## Acceptance criteria

- [ ] The warning does not appear on `/today`
- [ ] The offline badge updates immediately when an item is queued (not stale)
- [ ] The fix does not change the badge's visible behavior — only the re-render frequency

## Notes

Filed 2026-08-25 during TURF-041's launch-readiness review. Found by a `redline` pass; flagged as
pre-existing (not introduced by the review's fixes). Worth its own ticket because the offline banner is
the one crew-facing component where staleness has real user impact — a crew tapping Complete needs to see
the depth increment immediately, or they conclude the action did not work.

The handoff already names this as a priority: "the offline banner, the one component the handoff says
must never show a stale depth."
