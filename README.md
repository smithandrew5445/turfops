# TurfOps

Field-service management for a small lawncare, landscaping, and snow-removal operation.

**TurfOps is a working placeholder name.** It lives in exactly one file,
`src/config/brand.ts` (ADR-0004).

The problem: today the same job's information lives in three places that don't talk to each
other — scope of work in Word, money in QuickBooks, property details on paper in the truck.
Nothing reconciles. This app makes one durable record per property carrying scope, access
details, service history, and money in a single thread, so each stage inherits from the last
instead of being retyped.

Two phases, both real:

1. **Portfolio piece** — a live, demoable app.
2. **Working software** — the tool the owner actually runs the business on.

Not for sale. No multi-tenancy, no billing/subscription system, no white-labeling.

## Current status — honest version

Slice 1 (property record + visit tracking) has landed. What that means concretely:

| Area | State |
|---|---|
| Schema | Customers, properties, divisions, visits, photos, auth tables. One migration: `drizzle/0000_slice1_core_schema.sql`. |
| Domain logic | Visit status transitions, money, date/time, `Result` — 568 unit tests passing. |
| Authorization | Role model, permissions, guards, route policy: **written and tested.** |
| Authentication | **Not wired.** See below. |
| Screens | Office property record, field "today" screen, both wired to real queries. |
| Adapters | Geocoder (US Census), storage (S3-compatible), notifier (email + push). No weather adapter yet. |
| Seed data | **Not built** (TURF-012). |

**Authentication is not wired, and every guard therefore denies.**
`src/auth/session-provider.ts` ships `denyAllSessionProvider`, which returns `null`. That is
deliberate: a stub returning a fabricated office session would make every Server Action look
authorized in development and would ship that way. The consequence is that a freshly cloned,
freshly migrated app renders the **designed denied state** on both screens — a signed-out
panel with a way back in, not an error page. `src/auth/README.md` lists the remaining wiring
steps.

**There is no seed script yet.** TURF-012 covers it. Because there is no authenticated
session and no data to read, the populated-state end-to-end tests are `test.fixme`'d rather
than made green dishonestly: **24 of 32 Playwright tests are pending**, each naming its exact
unblocking condition (TURF-011 for the session, TURF-012 for the data). The 8 that run cover
the denied state and a home-page smoke check — which is what a real user hits today.

**No screenshot here yet, because there is no populated screen to shoot.** The visual design
artifacts that do exist are the clickable HTML wireframes in `wireframes/` — open
`wireframes/index.html` in a browser.

## Stack

Next.js 16 (App Router) · TypeScript strict · Tailwind v4 + shadcn/ui conventions ·
Postgres 17 · Drizzle ORM · Better Auth · Zod v4 · Vitest · Playwright · S3-compatible
object storage.

**Next 16, not 15.** Upgraded to clear three high-severity CVEs in sharp/libvips whose only
fix was the major bump. `eslint-config-next` ships native flat config on 16 and must not be
wrapped in `FlatCompat`.

One Next.js app, one `package.json` — not a monorepo (ADR-0001). Layering is
one-directional:

```
app/ → actions/ → domain/ → db/
                     ↓
                 adapters/
```

`src/domain/` contains no framework imports at all.

## Run it from a clean clone

Prerequisites: Node 22+, Docker (for Postgres), npm.

```bash
git clone <repo> && cd <repo>
npm install
cp .env.example .env          # then read the comments in it
npm run db:up                 # starts Postgres 17 in Docker on :5432
npm run db:migrate            # applies drizzle/0000_slice1_core_schema.sql
npm run dev                   # http://localhost:3000
```

`npm run db:up` brings up only the `db` service from `docker-compose.yml`, so `npm run dev`
runs on the host against a containerized database — the normal development loop.

`.env` needs a real `AUTH_SECRET` even though auth is not wired yet:

```bash
openssl rand -base64 32
```

Geocoding (US Census) and weather (NWS/NOAA) need **no credentials** — that is why they were
chosen (ADR-0007, ADR-0008). S3 storage credentials are only needed once photo upload is
exercised.

`BUSINESS_TIME_ZONE` defaults to `America/New_York` and is read only by
`src/lib/datetime.ts`. Every date and time in the app renders in that zone rather than the
viewer's (ADR-0010).

### What you will see

The home page, then the two Slice 1 screens in their denied state:

- `/properties/412-ridgeway` — office property record (desktop)
- `/today` — field route screen (mobile)

Both return HTTP 200 with a designed signed-out panel. That is correct current behavior, not
a bug.

## Checks

```bash
npm run typecheck      # tsc --noEmit
npm run lint           # eslint (flat config, native to Next 16)
npm test               # vitest run — 568 unit tests
npm run test:watch     # vitest in watch mode
npm run test:e2e       # playwright; starts `npm run dev` itself if needed
```

Playwright runs two projects: `office-desktop` (Desktop Chrome) and `field-mobile`
(Pixel 7) — crew screens are mobile-first, so they get their own project rather than a
desktop run at a narrow viewport. Set `E2E_BASE_URL` to test an already-running server
instead of letting Playwright start one.

Unit tests are colocated (`money.ts` beside `money.test.ts`). End-to-end tests live in
`e2e/`. Adapters ship a `fake.ts`, so no test hits the network or spends money.

## Database commands

```bash
npm run db:up          # docker compose up -d db
npm run db:generate    # drizzle-kit generate — new migration from schema changes
npm run db:migrate     # drizzle-kit migrate — apply pending migrations
npm run db:push        # drizzle-kit push — schema straight to DB, development only
npm run db:studio      # drizzle-kit studio
```

## Docker and the standalone build

The Docker image is maintained from day one, not retrofitted at migration time — that is
rule 2 of the portability budget (ADR-0011).

`next.config.ts` sets `output: 'standalone'`, which emits `.next/standalone/server.js` plus
only the `node_modules` actually reached. `outputFileTracingRoot` is pinned to the project
directory: Next otherwise walks up looking for a workspace root, and a stray
`package-lock.json` in a parent directory silently nests the output under the inferred path,
producing an image that cannot boot.

The `Dockerfile` is a three-stage build on `node:22-alpine` — `deps` (`npm ci`, cached on the
lockfile), `builder` (`npm run build`), `runner` (non-root `nextjs:nodejs`, port 3000,
`CMD ["node", "server.js"]`). **The build must not need a live database.** If it ever fails
for want of `DATABASE_URL`, something is querying at module scope; fix that rather than
baking in a URL.

```bash
npm run docker:build   # docker compose build
npm run docker:up      # docker compose up — app + Postgres together
```

`docker-compose.yml` serves both uses deliberately: the local development database, and the
phase-2 VPS deployment. Inside the compose network the app reaches Postgres at the service
name `db`, not `localhost`. The `db` service has a `pg_isready` healthcheck and the app
`depends_on` it — without that the app starts before Postgres accepts connections and
crash-loops.

## Hosting

- **Phase 1:** Vercel Hobby + a free Postgres tier + Cloudflare R2 — about $0/mo plus a
  domain.
- **Phase 2:** a small VPS running the Docker image — about $8/mo.

Vercel's Hobby tier forbids commercial use and free Postgres tiers pause on inactivity, so
the phase-2 move is inevitable. It is budgeted as a config change rather than a rewrite:
plain Postgres, standard Node runtime, no platform-only primitives, cron as an authenticated
route handler, S3-compatible storage only, and every paid external service behind an
interface we own. See ADR-0011 and `docs/adapters.md`.

## Documentation

| Document | What it holds |
|---|---|
| `CLAUDE.md` | Project context, cost rules, domain rules, the agent team |
| `docs/standards.md` | Naming, TypeScript, comments, tickets, commits |
| `docs/roadmap.md` | The ordered build plan, slices 1–6 |
| `docs/domain-rules.md` | Authoritative trade rules behind the schema |
| `docs/security-baseline.md` | Roles, permissions, what is not hardened yet |
| `docs/adapters.md` | Every vendor interface and what a swap touches |
| `docs/decisions/` | Architecture decision records |
| `docs/tickets/` | `TURF-<n>` tickets, committed with the code |
| `docs/case-study.md` | The portfolio write-up |
| `wireframes/` | Clickable HTML wireframes |
