# Goals: progress tracker

Where each goal stands. Update a row when something ships, and change the date.
The detail stays in the ticket; this file is the scoreboard.

**Last updated:** 2026-12-21

Legend: ✅ done · 🟡 partial / in progress · ⬜ not started · 🚫 out of scope by decision

---

## 1. The two phases

| Goal | Status | Where it stands |
|---|---|---|
| **Phase 1: portfolio piece**, live and demoable | 🟡 | Demo live at turfops-mu.vercel.app with a nightly reset (TURF-041, 036). Public pages, the dead history link and the stale agreement copy are fixed on `main` but **not deployed** (TURF-074, 053, 066, 067). The support email is a placeholder (TURF-075). **Gap:** the repo is still private. |
| **Phase 2: working software** the owner runs the business on | ⬜ | Blocked on a VPS and on TURF-043 (backups; `sentinel` holds the veto). The Docker image has been built and booted (TURF-042). Snow capture has started (TURF-014). Messaging and invoicing are not built. |

## 2. Roadmap slices (`docs/roadmap.md`)

| Slice | Status | Notes |
|---|---|---|
| 1. Property record + visit tracking | ✅ | TURF-001–013 and the gap tickets. The last gap (TURF-028) closed 2026-08-30. |
| 2. Suspended status, equipment, assignment | ✅ | Equipment screens and assignment UI shipped (TURF-032/033). |
| 3. Information section (shop binder) | 🟡 | Increment 1 (CMS) and increment 2 (offline pinning) shipped. Images shipped. **Open:** video does not render on `/today`, and the ADR for rejecting video is unwritten (TURF-049). |
| 4. Manual trip + arrival logging | ✅ | Arrival/departure with crew correction (TURF-059). Per-vehicle odometer log (TURF-060). |
| 5. Worker ↔ office messaging | ⬜ | Not started. The `Notifier` adapter has only a fake; no real email or push channel yet. |
| 6. Profitability analysis | 🟡 | Increment 1 `/costing` shipped: right-sizing and revenue per worker-hour by crew. |
| Route sequencing (manual) | ✅ | TURF-068: the office reorders today's stops. Standing route order has no editor, by design. |

## 3. The job-costing spine: the seven features

The capture comes first and the analysis follows. "Capture" means the data is recorded; "Screen"
means someone can see the result.

| Feature | Capture | Screen | Notes |
|---|---|---|---|
| Equipment right-sizing | ✅ | ✅ | `/costing`; assignment history closes rows when a machine moves |
| Arrival / departure times | ✅ manual | ✅ | `source: manual \| geofence`; geofence is a later phase |
| Revenue per worker-hour | 🟡 | 🟡 | By crew only. Per-worker needs named people (TURF-069, TURF-038). Office-only, always |
| Drive-time analysis | 🟡 | ⬜ | Odometer and timestamps captured; no analysis yet |
| Dual-service bundling | ✅ | ⬜ | Data exists; the analysis is unbuilt |
| Account keep / drop | ✅ | ⬜ | Unbuilt |
| Crew color-coding + cross-crew help | ✅ | ✅ | Master list (Slice 2) + per-visit assists (TURF-045) |

## 4. Snow (structurally different from mowing)

| Goal | Status | Ticket |
|---|---|---|
| Inches per push on the crew screen, plus snow note presets | ✅ | TURF-014 |
| Snow contract types (per-push / per-inch / seasonal / hourly) | ⬜ | needs agreements |
| Materials capture on the crew screen | ✅ | TURF-028 |
| No-salt exception, recorded and enforced | ✅ | TURF-028 (d) |
| Materials purchase reconciliation | ⬜ | TURF-016 |
| Billable equipment hours | ⬜ | TURF-017 |
| Where snow may not be piled | ✅ | TURF-037 (on `work/2026-12-21`) |
| Who was driving (subcontractors) | ⬜ | TURF-038 |

## 5. Portability budget (the phase-2 move must be a config change)

| Rule | Status | Evidence |
|---|---|---|
| 1. Plain Postgres via Drizzle | ✅ | 12 standard migrations |
| 2. `output: 'standalone'` + working Dockerfile | ✅ | Built and booted (TURF-042) |
| 3. No Vercel-only primitives; cron is an authenticated route | ✅ | `vercel.json` only triggers `/api/cron/reset-demo`; a VPS cron can call the same route |
| 4. Self-hostable auth library | ✅ | Better Auth (ADR-0012) |
| 5. Every paid service behind an adapter | 🟡 | Geocoder, storage and notifier exist. Weather and maps adapters are not built yet |
| 6. S3-compatible storage only | ✅ | Hand-rolled SigV4, no AWS SDK |

## 6. Cost rules

| Rule | Status |
|---|---|
| Geocode once at creation (US Census), cached forever | ✅ ADR-0007 |
| Weather from NWS/NOAA, polled and cached | ⬜ not built (ADR-0008 decided) |
| MapLibre + OSM for maps | ⬜ not built |
| Manual route sequencing, no routing API | ✅ ADR-0009, TURF-068 |
| Compress/resize photos on upload | ✅ TURF-022 |
| Email + web push only, no SMS | 🟡 decided; neither channel is real yet (Slice 5) |
| Phase 1 costs $0 + domain | ✅ Vercel Hobby + Neon + R2 |

## 6b. Fits the real operation (Minnesota)

| Item | Status |
|---|---|
| Business timezone is Central, labelled on screen | ✅ ADR-0010 amendment |
| Agronomy, materials and seed data fit Minnesota | ✅ TURF-076 |

## 7. Future customer portal: design for it, don't build it

| Readiness item | Status |
|---|---|
| `Notifier` has email + push channels, email-first | 🟡 interface only |
| Photos carry uploader + `source` (crew / customer) | ✅ TURF-005 |
| Auth roles are a real model, not `is_admin` | ✅ TURF-011 |

## 8. Credibility / housekeeping

| Item | Status |
|---|---|
| CI runs `npm run verify` on push | ✅ `.github/workflows/verify.yml` |
| Integration tests against real Postgres | ✅ TURF-034; host-portable since 2026-10-02 |
| e2e suite stable (parallel + serial) | ✅ TURF-039, 046 |
| Tested backup + restore | 🟡 TURF-043 |
| Repo public on GitHub | ⬜ owner action |
| Portfolio case study | 🟡 `docs/case-study.md` exists; keep it current |
| Out of scope forever: multi-tenancy, billing, white-labeling, SMS | 🚫 |
