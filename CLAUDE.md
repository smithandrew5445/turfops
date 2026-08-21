# Project Context

**Working name: TurfOps** — a placeholder that will change. The name lives only in
`src/config/brand.ts`; never hardcode it anywhere else (ADR-0004).

Read before writing code: `docs/standards.md` (naming, comments, tickets, commits) and
`docs/decisions/` (ADRs). Build order: `docs/roadmap.md`.

Field-service management software for a small lawncare, landscaping, and snow-removal
operation.

**Two phases, both real:**

1. **Portfolio piece** — a polished, live, demoable app that signals current full-stack
   competence to hiring managers.
2. **Working software** — the tool the owner actually runs their own business on.

Not for sale. No multi-tenancy, no billing/subscription system, no white-labeling — ever.

## Stack

Next.js 16 (App Router) · TypeScript (strict) · Tailwind + shadcn/ui · Postgres ·
Drizzle ORM · Better Auth · Vitest + Playwright · S3-compatible object storage.

**Next 16, not 15** — upgraded 2026-08-21 to clear 3 high-severity CVEs (sharp/libvips)
whose only fix was the major bump. Breaking changes from 15: `eslint-config-next` ships
native flat config and must NOT be wrapped in `FlatCompat`. See the Next.js agent rules
block at the bottom of this file and read `node_modules/next/dist/docs/` before writing
UI code — APIs and conventions differ from pre-16 training data.

Phase 1 hosting: Vercel Hobby + free Postgres tier + Cloudflare R2 (~$0/mo).
Phase 2 hosting: small VPS running the Docker image (~$5–15/mo).

## The portability budget

Vercel's Hobby tier forbids commercial use, and free Postgres tiers pause on inactivity.
The phase-2 move is **inevitable**, so it must be a config change, not a rewrite:

1. Plain Postgres only — standard connection string, standard SQL via Drizzle.
2. `output: 'standalone'` plus a working Dockerfile, maintained from day one.
3. No Vercel-only primitives. Standard Node runtime. Cron is an authenticated route handler.
4. Self-hostable auth as a library, never per-user vendor pricing.
5. Every paid external service (maps, geocoding, SMS, email, weather, storage) sits behind
   an adapter interface we own. Swapping a vendor touches exactly one file.
6. S3-compatible storage API only.

**Reject any dependency that can't be swapped without touching business logic.**

## Cost rules

Target: **~$8/mo self-hosted (~$95/yr)** in phase 2; **$0 plus a domain** in phase 1.

- Geocode each property **once at creation**; cache coordinates in Postgres forever.
- **US Census Geocoder** for geocoding — free, no key, public domain, no commercial
  restriction. Avoid Nominatim's public instance (discourages bulk use).
- **NWS/NOAA** for weather — free, no key, **no commercial restriction**. Do *not* use
  Open-Meteo's free tier: it is non-commercial only, which phase 2 would violate.
- MapLibre GL + OpenStreetMap tiles for display, not a per-request commercial maps SDK.
- Manual route sequencing (a `sort_order` column), not route optimization. Per-request
  routing APIs are the largest cost risk in this domain and buy little here.
- Weather polled on a schedule and cached, never per page load.
- Compress and resize images on upload (phone photo ≈ 4MB → target ≈ 300KB).
- **Notifications are email + web push only. SMS is out of scope** — the `Notifier`
  adapter keeps it addable later as a third channel.

## Domain rules that shape the code

- **Recurring agreements generate individual visits.** Visits are individually mutable
  (skipped for rain, rescheduled, doubled up) without corrupting the agreement.
- **Snow is structurally different from mowing** — event-driven, overnight, compressed
  window, contract types of per-push / per-inch / seasonal flat / hourly, with materials
  tracked and liability documentation (timestamps, photos) required.
- **Seasonality is first-class.** Agreements have active date ranges and seasonal pricing.
- Money as `numeric`/cents, never floating point. Timestamps always `timestamptz`.
- Crew screens are mobile, gloved, sunlit, and frequently offline. Office screens are
  desktop and data-dense. Same design tokens, different layout assumptions.

## Job costing is the spine

Equipment right-sizing, arrival times, revenue per worker-hour, drive-time analysis,
dual-service bundling, account keep/drop decisions, and crew color-coding are **all the
same feature**: one record of *who did what job, on what equipment, from when to when, for
how much revenue*. Capture it well and they're queries; capture it badly and they're seven
half-features that don't reconcile.

**Build the data to run the analysis, even when the analysis ships later.**

Two standing rules that follow:
- Cross-crew help is recorded **per visit, not per property** — "crew 1 finished early and
  helped crew 2 at this address today" must be expressible.
- Arrival/departure timestamps and odometer readings carry
  `source: 'manual' | 'geofence'`. Crews enter these manually for now; geofenced capture
  is a later phase writing to the **same fields**. Per-worker profitability is
  **office-only, never crew-visible** — see `docs/roadmap.md` for why.

See `docs/roadmap.md` for the ordered build plan.

## Known future direction — design for it, don't build it

A **customer-facing portal or opt-in app** is likely: customers submitting photos and
concerns, and receiving notifications from us. Not in scope now. It is recorded here so
every agent designs with it in view rather than retrofitting it later.

What this costs us today — roughly an hour of care, no extra features:

1. **The `Notifier` adapter has `email` and `push` channels.** Customer-facing
   notifications must be **email-first, with push as a bonus, never push-only** — a
   homeowner will often not install a PWA or grant notification permission. Anything
   important (invoice ready, crew arriving tomorrow) has to work over email alone.
   Crew push is different and safe to rely on: few devices, we control them.
2. **Photos carry an explicit uploader and a source (crew vs. customer).** A
   customer-submitted photo is a *request*, not a service record: different lifecycle,
   and it is untrusted external upload requiring moderation. One column now keeps that
   path separable later.
3. **Auth roles are a real modeled concept, not an `is_admin` boolean.** A customer role
   sees only its own properties. Adding a third role to a real role model is easy;
   retrofitting one onto a boolean is not.

Cost impact: negligible. Higher email volume could eventually cross a free-tier
threshold (~3k sends/mo), which at ~150 properties is a long way off.

## The agent team

Talk to **`foreman`**; it runs the others.

| Agent | Role |
|---|---|
| `foreman` | Orchestrator — sequences specialists, reconciles output |
| `scope-warden` | Product / YAGNI enforcer (read-only) |
| `green-thumb` | Trade domain expert: business reality (read-only) |
| `field-scout` | Field conditions, mobile + offline UX (read-only) |
| `blueprint` | Senior architect; owns the portability budget |
| `bedrock` | Postgres schema, migrations, indexes, RLS |
| `conduit` | API contracts, validation, vendor adapters |
| `palette` | UI/UX, design system, accessibility |
| `sentinel` | Security and reliability; owns backup verification |
| `redline` | QA / devil's advocate (read-only, cannot self-fix) |
| `scribe` | Docs, ADRs, portfolio case study |

Standard feature flow: `scope-warden` → `green-thumb` (+ `field-scout` if crew-facing) →
`blueprint` → `bedrock` + `conduit` → `palette` → `redline` → `scribe`.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
