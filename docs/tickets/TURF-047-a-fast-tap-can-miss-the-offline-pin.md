# TURF-047: a crew who taps straight through can miss the offline pin

Slice: 3 — a gap in increment 2 (offline pinning), not a regression
Status: todo
Size: S

## Why

The pinned-article list reaches the service worker asynchronously. `/today` renders,
`FieldCacheRegistrar` announces the viewer role, and *then* announces the slugs — two `postMessage`
hops through a worker that may itself have been asleep. Until the second one lands, the worker holds
no pinned list, and a worker with no pinned list **refuses to cache any article**, which is the
correct fail-closed default.

So there is a window — a few hundred milliseconds on a warm device, longer on a cold one — in which a
crew who opens the app and taps straight into "Shop info → End of day shop lockdown" has that
navigation refused for caching. **And the worker has no reason to fetch it again**, so the article is
simply not on disk. The badge on the index still says "Saved on this device", because the badge
reflects the `is_offline_pinned` column rather than what the worker actually holds.

That last sentence is the real defect. The window itself is small and self-correcting on the next
visit; a label that overstates what is on the device is the thing a crew would rely on and be wrong
about — in a dead zone, which is the only place it matters.

## How it was found, including the diagnosis I got wrong twice

An e2e assertion that passed in isolation and on a single-file run, and failed inside the full
226-test suite. That shape — passes alone, fails under load — is the signature of a real race rather
than a flaky test, so it was worth chasing rather than retrying.

**My first fix was aimed at the wrong cause.** I assumed the slug announcement never landed before the
article was fetched, and made the test wait for the `/__turfops_pinned` marker. The suite failed
again in the same place. Instrumenting it showed the marker *does* arrive with both slugs — it just
needs the second page load, because the first load of a session happens before the worker controls
anything.

**What is actually going on: three asynchronous things have to line up**, not one. The worker has to be
controlling the page, it has to have been told the viewer is `crew`, and it has to have been told the
slug list. Each is a `postMessage` to a worker the browser may have let go idle. A fixed number of
reloads is a bet on how long that takes on a machine also running 225 other tests.

The test now drives the app the way a crew does — route, binder, article — and repeats until the
worker actually holds what it needs, checking the worker's own cache rather than a proxy for it, with
a bound so a genuine failure still fails. Verified non-vacuous by disabling the pinning branch: it
reports "The worker never cached the binder index and the pinned article after five passes" instead of
an opaque timeout.

**That is the right fix for the test and it does not fix the product.** A real crew does not retry five
times, and the window above is real — just narrower and differently shaped than I first described.

## Options

1. **Cache on demand when a pinned article is requested but not yet allowlisted.** The worker could
   consult the marker, find nothing, and re-check after the list arrives. Adds a retry path to the one
   file whose whole design argument is that its policy is simple enough to read.
2. **Have the badge reflect what the worker actually holds** rather than the column. Honest by
   construction, and it turns the whole problem from "a missing cache entry" into "a label that tells
   the truth". Needs a client component on the binder index that reads CacheStorage — a small island
   on a screen that is currently pure server-render.
3. **Announce the pinned list from the binder index too**, not only `/today`. Cheapest by far: by the
   time the crew is looking at the list of articles, the worker has been told twice. Does not close
   the window, narrows it substantially.
4. **Do nothing.** Defensible: the crew opens the app at the shop and the list lands minutes before
   they lose signal, and the next online visit to the article caches it.

**Recommendation: 3 then 2.** Option 3 is a one-line change to a page that already renders for this
exact viewer, and it removes the realistic version of the race. Option 2 is the one that makes the
screen honest, and it is worth doing on its own merits — a badge that promises offline availability
should be reading the cache, not a column.

Option 1 last, and possibly never: `public/sw.js` exists in the form it does because the caching
policy is business logic and has to stay readable. A retry queue inside it buys a narrow window at
the cost of the property that makes the file trustworthy.

## Acceptance criteria

- [ ] The realistic race is closed or narrowed to the point where a crew arriving at a dead zone has
      the pinned articles they were told they have
- [ ] The "Saved on this device" badge does not claim more than the device actually holds
- [ ] Whatever ships is covered by the `sw.js` policy tests (`src/offline/service-worker-policy.test.ts`),
      which run against the real shipped source

## Notes

Filed 2026-08-24, immediately after shipping the increment that introduced it. Not folded into that
work because the fix has a design question in it (which of the four above) and the increment is
otherwise complete and verified — pinned articles and the binder index both genuinely readable with
the radio off, proven by disabling the pinning branch and watching the article return 503.

Related: TURF-027 (the worker itself), TURF-046 (the e2e brittleness found in the same session).
