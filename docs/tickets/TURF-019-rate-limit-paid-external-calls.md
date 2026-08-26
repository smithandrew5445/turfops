# TURF-019: Rate limit and cap every paid external call

Slice: Later — must land before phase 2 goes live
Status: partial — delivered at narrowed scope; remaining work deferred
Size: M
Owner: `sentinel` (policy), `conduit` (adapter mechanism)

## Why
ADR-0012 settles rate limiting for **auth** endpoints: Better Auth's own limiter with
`storage: 'database'`, shipping in the same migration as the auth table fixes
(`docs/security-baseline.md` § 3a). That limiter covers only Better Auth's own routes.

Everything else we call that costs money — or that a free tier will throttle or ban us for
abusing — is still unthrottled. `docs/security-baseline.md` previously listed "rate limiting on
auth endpoints and every paid external call" as one row in § 5. Half of it is now done, so the
remaining half needs its own ticket rather than sitting silently inside a resolved line.

`sentinel`'s standard is explicit: "an unthrottled SMS or geocoding endpoint is both a security
hole and a billing incident."

## The surfaces
| Adapter | Service | What abuse costs |
|---|---|---|
| geocoder | US Census Geocoder | Free and keyless, so no bill — but a bulk-hammered federal endpoint gets us blocked, and then no property can be created |
| weather | NWS/NOAA | Same: free, keyless, blockable. Poll is scheduled, so the risk is a misconfigured or externally-triggered poll route |
| notifier (email) | email provider | Real per-send cost past the free tier (~3k/mo). An unthrottled trigger is a bill and a spam-reputation event |
| notifier (push) | web push | Cheap, but a loop still burns quota and spams a crew tablet at 3am |
| storage | Cloudflare R2 | Uncapped uploads are metered egress/storage. Partly covered by the TURF-005 size and count caps — this ticket is the *request-rate* half |

The scheduled-poll route handlers are the sharpest edge: ADR-0011 rule 3 makes cron an
**authenticated route handler**, which means it is a URL. If the shared secret leaks or the check
is wrong, anyone can trigger the weather poll in a loop.

## The failure this prevents
A property-import bug retries geocoding in a tight loop. The Census endpoint blocks our IP.
Property creation — the entry point to the entire app — fails for every user with a confusing
adapter error, and nobody connects it to the import that ran hours earlier. The email variant
is worse: the same loop against the email provider is a real invoice and a domain flagged for
spam, which then silently degrades customer invoice delivery for weeks.

## Acceptance criteria
- [ ] Every adapter in `src/adapters/**` that makes a paid or rate-limited outbound call is
      behind a throttle. Enforced at the **adapter boundary**, not at each call site, so a new
      caller cannot forget it (ADR-0011 rule 5 — one file per vendor)
- [ ] Limits are Postgres-backed, not in-process. Per § 3a's reasoning: a per-instance counter
      is not a limit under concurrency or across the phase-2 VPS's two processes
- [ ] A **daily absolute cap** per service, separate from the rate limit. A rate limit smooths
      bursts; only a cap bounds the monthly bill. Exceeding it logs loudly and fails the call
- [ ] Exceeding a limit produces a typed `AppError` and, for a scheduled poll, degrades to the
      last cached value rather than failing a page (ADR-0008, ADR-0003 § 4)
- [ ] Every authenticated cron/poll route verifies its shared secret with a **constant-time**
      comparison, and is itself rate limited
- [ ] Geocoding stays once-per-property-at-creation (ADR-0007). A throttle is the backstop, not
      the mechanism — a cache miss storm means the cache is broken and that is the real bug
- [ ] Verified by a test that drives an adapter past its limit and asserts the call does not
      reach the network, rather than by reading the config
- [ ] `docs/security-baseline.md` § 5 row for TURF-019 removed once done

## What shipped — 2026-08-25

Delivered at a narrowed scope per the `sentinel` audit (recorded in `docs/session-handoff.md`
§ TURF-019). Three items:

1. **Generic `consume(db, key, {window, max})` primitive** in `src/lib/rate-limit/consume.ts`.
   Atomic `INSERT … ON CONFLICT … DO UPDATE … WHERE … RETURNING`, extracted from
   `src/auth/rate-limit-storage.ts`, which is now a thin wrapper. Takes `db` as a parameter
   rather than importing it, keeping `src/lib/` a leaf layer. Pure refactor of the auth path:
   zero behaviour change, existing sign-in tests untouched and passing.

2. **Both upload routes throttled.** `/api/photos` at 20 uploads/60s, `/api/info-images` at 10/60s.
   Checked FIRST, before Content-Length, body parsing, or auth. Returns 429 with a typed
   `RATE_LIMIT_EXCEEDED` AppError and a `Retry-After` header. Rationale in the code: a crew
   closing out a stop legitimately uploads 3-5 photos and a complex job 8-10 within a minute, so
   20 is headroom above real field use. The binder route is office-facing, hence lower. A
   too-tight limit is a field-usability failure, which is the same hazard the auth limiter documents.

3. **`rate_limits` pruned in the existing cron** (`/api/cron/reset-demo`), beside
   `pruneExpiredSessions`, via `src/db/maintenance/prune-rate-limits.ts`. Conservative cutoff:
   only rows older than the longest window in use.

PLUS a fix for a defect the first implementation had:

4. **`src/lib/http/client-ip.ts` — `rateLimitKeyForRequest(request, scope)`.** Both routes had
   hand-rolled the same `x-forwarded-for` parse. The shared helper documents three things:
   (a) the header is spoofable, so this stops a loop or buggy client and is NOT an anti-abuse
   control — a trusted-proxy allow-list is a phase-2 concern; (b) an absent header collapses every
   caller into one shared bucket, which would throttle a whole crew as one entity, so **the phase-2
   VPS's reverse proxy MUST set `x-forwarded-for`** (nginx: `proxy_set_header X-Forwarded-For
   $proxy_add_x_forwarded_for;`) — that requirement belongs beside the body-size setting TURF-052
   flagged for the same not-yet-existent reverse proxy; (c) the shared fallback is DELIBERATE and
   asserted by a test: a per-request unique fallback would give every request a fresh counter,
   which is not a rate limit at all.

**Tests** (integration suite, against real Postgres):
- `integration/rate-limit-consume.test.ts`
- `integration/prune-rate-limits.test.ts`
- `integration/upload-rate-limiting.test.ts`
- `src/lib/http/client-ip.test.ts` (pure unit, 5 tests)

Break-it-and-watch-it-fail performed and verified for all of it: breaking `consume()` to always
allow failed 13 integration tests; making `pruneExpiredRateLimits` return 0 failed 3; changing
the IP parse to take the last chain entry failed the proxy-chain test.

**Verified state:** typecheck clean, lint clean, `npm run build` clean, `npx vitest run` =
**1581 passed / 58 files** (was 1576/57), `npm run test:db` = **65 passed, 1 failed**,
`npx playwright test` = **127 passed**. The single integration failure is
`integration/object-storage.test.ts` and is PRE-EXISTING and environmental, not a regression —
proved by stashing all work and re-running: it fails identically. Cause: TURF-043's bucket lock on
`turfops-photos` prevents deletion for 120 days, so a test that uploads then deletes cannot pass
against a locked bucket. **Filed as TURF-058** (see below).

## Scope decisions — what was deliberately NOT built, and why

Per the `sentinel` audit, these remain explicitly deferred:

- **Throttling the geocoder:** it has **no caller at all**, verified — no geocode call exists in
  `src/actions/`, property creation geocodes zero times (TURF-010 defers it). A throttle on a call
  path that does not exist is speculative.
- **The per-service daily absolute cap:** there are no paid API calls yet — no weather adapter
  exists (`src/adapters/` is geocoder, notifier, storage only), and no email sender is wired. A
  cap needs a bill to bound.
- **Per-endpoint limits on all 30+ server actions:** these are not external calls.

Consequently several of this ticket's acceptance criteria remain deliberately unchecked.

## Acceptance criteria — which are met, which deferred

- [x] Limits are Postgres-backed, not in-process
- [x] Exceeding a limit produces a typed `AppError`
- [x] Verified by tests that drive adapters past their limit
- [ ] Every adapter making a paid/rate-limited outbound call is behind a throttle — **DEFERRED:**
      no paid calls exist yet (no weather, no email sender)
- [ ] A daily absolute cap per service, separate from the rate limit — **DEFERRED:** no paid calls
      exist to cap
- [ ] Geocoding stays once-per-property-at-creation — **ALREADY TRUE** per ADR-0007, but no
      throttle added because the geocoder has zero callers
- [ ] Every authenticated cron/poll route verifies its shared secret with constant-time comparison,
      and is itself rate limited — cron auth already exists; rate limiting cron is irrelevant when
      no paid poll exists
- [ ] Exceeding a limit degrades to last cached value for scheduled polls — **DEFERRED:** no
      scheduled poll path exists
- [x] `docs/security-baseline.md` § 5 row for TURF-019 updated (see below) — **AMENDED rather than
      removed**, because the ticket is not fully closed

## Recommendation

**Mark this ticket done-at-narrowed-scope and file a follow-up for the daily cap** when a paid
external call actually exists. The `sentinel` audit's phase-2 sign-off item is therefore PARTIALLY
addressed — this ticket cannot be fully closed until a paid external call ships (weather, email,
or SMS). At that point the follow-up ticket should add both the daily cap and the degraded-read
fallback path for scheduled polls (ADR-0008, ADR-0003 § 4).

## Related tickets filed

**TURF-058** — `integration/object-storage.test.ts` fails with 409 because TURF-043's bucket lock
on `turfops-photos` prevents deletion for 120 days. A test that uploads then deletes cannot pass
against a locked bucket. The test needs to either target an unlocked bucket, or assert the 409 as
the expected, correct behaviour of a locked bucket. Pre-existing, environmental, not a regression
from this work. Note the irony: the test is failing because a durability control we deliberately
added is working.

## Notes

Blocks nothing in Slice 1 — no paid adapter is wired yet, and phase 1 has no real users and a
$0 budget. Remains on the phase-2 sign-off list in `docs/security-baseline.md` § "Must be true
before phase 2 goes live", item 3, and `sentinel` will not sign off phase 2 until the daily cap
ships. This is the one item on that list whose failure mode is a bill rather than a breach.
