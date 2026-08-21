# TURF-019: Rate limit and cap every paid external call

Slice: Later — must land before phase 2 goes live
Status: todo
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

## Notes
Blocks nothing in Slice 1 — no adapter here is wired yet, and phase 1 has no real users and a
$0 budget. It is on the phase-2 sign-off list in `docs/security-baseline.md` § "Must be true
before phase 2 goes live", item 3, and `sentinel` will not sign off without it: this is the one
item on that list whose failure mode is a bill rather than a breach.
