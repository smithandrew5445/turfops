# TURF-027: the app cannot be reopened in a dead zone — no service worker

Slice: 1 — Property record + visit tracking
Status: todo
Size: M

## Why

Found while writing the TURF-013 offline round-trip e2e spec, by the test failing for a reason that
turned out not to be a test problem.

`page.reload()` with the radio off fails outright:

```
Error: page.reload: net::ERR_INTERNET_DISCONNECTED
```

There is no service worker, so there is **no cached document**. In the field that means:

> A crew force-closes the app in a dead zone to clear a frozen map — which is the exact scenario in
> TURF-013's failure story, and something crews actually do — and cannot reopen it until they have
> signal again.

## What this does and does not undo

TURF-013 still holds: the queued write **survives**. It is in IndexedDB, it is counted, and it flushes
when the radio comes back. Nothing is lost. What fails is the **shell** — the crew cannot see their
route, their standing notes (the gate code, the dog warning), or the queue depth until they are back
in coverage. They are standing at an address with a tablet that will not boot.

So this is not a data-integrity bug like the one TURF-013 fixed. It is a "the software is absent
exactly when the crew needed it most" bug, which is its own kind of serious for a crew screen.

## Acceptance criteria

- [ ] `/today` loads from cache with the radio fully off
- [ ] The standing crew notes for the current stop are readable offline — a gate code and an animal
      warning are the highest-stakes content on the screen and the whole reason it exists
- [ ] A cached route that is stale says so plainly, with the time it was fetched. A crew acting on
      yesterday's route because it rendered confidently is worse than an honest "last updated 6:40am"
- [ ] The queue depth and the offline banner behave identically to the online-shell case
- [ ] The e2e assertion in `e2e/offline-queue.spec.ts` is upgraded to a genuinely offline reload, and
      the staging note in that file's header is deleted

## Notes

The e2e spec currently stages the reload the way the real recovery happens — the tap is genuinely
offline, then the document is allowed to load while the WRITE path stays broken via `page.route`. That
covers the queue behaviour correctly and is a real field state (page loads, write does not land), but
it is a workaround for this gap and says so in the file.

Portability budget: a service worker is standard web platform, no vendor primitive, so it costs
nothing against the phase-2 move. Watch the cache-invalidation story rather than the caching one — a
crew screen serving a stale route silently is the failure mode to design against, which is why the
staleness label is an acceptance criterion and not a nice-to-have.
