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

Slice 1's spine (property record + visit tracking) is **sound but not complete**. What that
means concretely:

| Area | State |
|---|---|
| Schema | Customers, properties, divisions, visits, photos, auth tables. Three migrations in `drizzle/`, starting with `0000_slice1_core_schema.sql`. `drizzle-kit check` reports no drift. |
| Domain logic | Visit status transitions, money, date/time, `Result` — 790 unit tests in 21 files, passing. |
| Authorization | Role model, permissions, guards, route policy: **written and tested.** |
| Authentication | **Wired.** Better Auth, email + password, real sessions. Both demo logins work. |
| Screens | Five routes exist: `/` (landing), `/sign-in`, `/today`, `/properties`, `/properties/[id]`. Every app screen reads real queries. |
| Equipment (Slice 2) | Schema, migration and seed rows only. **No route, query or action touches the equipment tables** — the fleet list is unbuilt (TURF-032, TURF-033). |
| Write paths | **Thin but real.** Crew Complete/Skip persists through a durable offline outbox and survives a reload (TURF-013). `createVisit` still has zero callers, and the office crew-note edit does not persist (TURF-023). |
| Adapters | Geocoder (US Census), storage (S3-compatible), notifier (email + push). No weather adapter yet. |
| Seed data | **Built and working** (`src/db/seed/`, `npm run db:seed`). |

### Scope, stated plainly

The app has exactly **five** routes: `/`, `/sign-in`, `/today`, `/properties`,
`/properties/[id]`. There is no `/customers` list or detail route, no property create/edit route,
no equipment route, no photo upload pipeline (TURF-022), and no service worker (TURF-027).
`createVisit` is written and validated but nothing calls it, so the property record's "Add job"
button is a dead end. TURF-023 is the audit record of those gaps.

**Nothing is deployed anywhere.** Everything above is verified locally against real Postgres.

`/` is a real landing page as of TURF-024 — the problem statement, the demo credentials, and an
honest status, because it is the first unauthenticated screen anyone sees. It is now declared
public in `src/lib/auth/route-policy.ts`, so a signed-out visitor reaches it instead of being
redirected to `/sign-in?next=/`.

`/today` is also a deliberate substitution for the `/field/visits/[id]` route TURF-007
specified — a crew works a day, not a URL — and TURF-023 records it.

**Authentication is wired.** `src/instrumentation.ts` replaces `denyAllSessionProvider` with
the Better Auth-backed provider once per server instance, before the first request. Until that
line runs every guard denies, which is the correct order of operations — the fail-closed default
is what is in place during startup.

The shape of the auth tables is the library's, not ours, and that was a correction rather than a
plan. `src/db/schema/auth.ts` was originally written from a *reading* of Better Auth's core model
before `better-auth` was installed. The installed library expected a different shape — boolean
`emailVerified` where we had a timestamp, a raw session `token` where we had a hash, an `issuer`
column we did not have at all — and its Drizzle adapter calls `checkMissingFields()` on every
insert and throws, so the first sign-in would have failed hard. Finding it cost one command:
running `getAuthTables()` against the installed package instead of trusting the docs.
**ADR-0012** settles it: Better Auth owns the table shape, session-token hashing is dropped in
favour of the library's HMAC-signed cookie, and hashing moves to
`verification.storeIdentifier: 'hashed'` — where a password-reset token, which travels as a plain
URL segment, actually needs it. That ADR also caught a live bug: `verifications.value_hash` was
hashing a **user id** rather than the reset token, so the one secret that genuinely needed hashing
was stored in plaintext while a useless hash sat beside it.

Password reset is still off, because it needs an email sender the `Notifier` adapter has not been
wired to (TURF-019). The sign-in page says so rather than offering a link that silently sends
nothing.

**No screenshot here yet.** The screens do render on real seeded data now, so this is a gap in
the README rather than a gap in the app. The clickable HTML wireframes in `wireframes/` are the
visual artifact that exists in the meantime — open `wireframes/index.html` in a browser.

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
npm run db:migrate            # applies every migration in drizzle/
npm run db:seed               # loads the demo dataset
npm run dev                   # http://localhost:3000
```

`npm run db:up` brings up only the `db` service from `docker-compose.yml`, so `npm run dev`
runs on the host against a containerized database — the normal development loop.

`.env` needs a real `AUTH_SECRET` — Better Auth signs the session cookie with it, so sign-in
fails without one:

```bash
openssl rand -base64 32
```

Geocoding (US Census) and weather (NWS/NOAA) need **no credentials** — that is why they were
chosen (ADR-0007, ADR-0008). S3 storage credentials are only needed once photo upload is
exercised.

`BUSINESS_TIME_ZONE` defaults to `America/New_York` and is read only by
`src/lib/datetime.ts`. Every date and time in the app renders in that zone rather than the
viewer's (ADR-0010).

### Demo data

```bash
npm run db:seed        # tsx src/db/seed/index.ts — run after db:migrate
```

The dataset is **idempotent** — deterministic UUIDs from `src/db/seed/ids.ts` mean re-running
upserts rather than duplicating, and it never deletes, so a row you created by hand survives a
re-seed. Verified across three consecutive runs against real Postgres.

> **`db:seed` is not a reset, and the difference matters.** It restores every row the seed owns
> and **removes nothing else**. A customer, property, visit or equipment record added through the
> UI — by you, or by a visitor to the public demo — survives every future `db:seed` untouched.
> That is deliberate: this database doubles as the owner's real one, and a seed that truncated
> would delete real work.
>
> The destructive counterpart is a separate command:
>
> ```bash
> npm run db:reset-demo   # DELETES every row the seed does not own, then restores the seeded rows
> ```
>
> It **refuses to run unless the database is named `turfops_demo`, `turfops_test`, `turfops_e2e`,
> `turfops_scratch`, or ends in `_demo` / `_test` / `_e2e` / `_scratch`**
> (`src/db/destructive/allowed-database.ts`). The business database is deliberately not on that
> list and there is no override flag. See `docs/security-baseline.md` § 4a and TURF-036.

What it loads: 3 divisions, 10 customers (one suspended for non-payment, one closed after the
2025 season), 16 properties, 70 visits, 184 status events, 14 photo rows, 3 cross-crew assists,
and 2 user accounts.

It is shaped for the demo rather than for volume:

- **"Today" is 2026-08-21** (`TODAY` in `src/db/seed/data.ts`), which carries a full 10-visit
  route across both crews with exactly one visit `in_progress` — so `/today` shows completed
  stops, one in flight, and stops still ahead.
- **One property has 30 visits**, so the property record's "Load earlier activity" pagination
  is demoable rather than theoretical.
- Photo rows carry object keys that 404 without real S3 credentials. That is expected.

**Demo credentials live in `src/db/seed/accounts.ts`** — an office user and a crew user
assigned to "Crew A". They are non-secret by design (`.example` is a reserved TLD, RFC 2606) and
are also printed on the landing page, so a reader does not have to open the repository to try the
app:

| Role | Email | Password | What it shows |
|---|---|---|---|
| Office | `demo.office@turfops.example` | `demo-office-2026` | The property record — scope, gate codes, standing notes, history, and money. |
| Crew | `demo.crew@turfops.example` | `demo-crew-2026` | The day's route, mobile. Money is stripped server-side, so this screen structurally cannot show it (ADR-0013). |

Those strings exist twice on purpose: in `src/db/seed/accounts.ts` and in
`src/components/public/demo-credentials.tsx`. Importing the seed module into a public route would
pull the entire Drizzle schema into it to read four literals. **Change one, change both** — there
is no test enforcing the pairing.

### What you will see

- `/` — the landing page, reachable while signed out.
- `/sign-in` — real sign-in, either demo account.
- `/today` — field route screen (mobile). 10 stops on the seeded "today", one `in_progress`. Stop 4
  is the suspended account: the hold renders and **Start** is absent, with no money on the screen.
- `/properties` — office master address list (desktop). Colour-coded by crew, two filter axes as
  plain links, no revenue column. Office only; signed out it redirects to `/sign-in`.
- `/properties/412-ridgeway` — office property record (desktop).

Signed out, the two app screens return HTTP 200 with a designed signed-out panel rather than an
error. That is correct behavior, not a bug: the guards deny before any query runs.

## Checks

```bash
npm run typecheck      # tsc --noEmit
npm run lint           # eslint (flat config, native to Next 16)
npm test               # vitest run — 790 unit tests in 21 files
npm run test:watch     # vitest in watch mode
npm run test:e2e       # playwright; starts `npm run dev` itself if needed
```

The e2e suite currently reports **37 passed, 19 skipped** — the skips are the cross-project cases
that only make sense in one of the two viewports, plus one `test.fixme` on activity-thread
pagination.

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
npm run db:seed        # load the demo dataset, idempotent — restores seeded rows, deletes nothing
npm run db:reset-demo  # DESTRUCTIVE: deletes non-seeded rows, then restores the demo. Demo DB only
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

### Two databases, and this is not optional

**The public demo deployment and the business deployment use different connection strings,
pointing at different databases.** They are the same code and the same image; only
`DATABASE_URL` differs.

| Deployment | `DATABASE_URL` database | `NEXT_PUBLIC_DEMO_MODE` | Nightly `db:reset-demo` |
|---|---|---|---|
| Public demo | `turfops_demo` | `true` | yes |
| The business | `turfops` | unset | **never — it is refused** |

The reason is the whole of TURF-036: the demo login is printed on a page that is deliberately
indexed, so **anyone who finds the demo can write to whatever database it is connected to.** That
is acceptable against a disposable copy and unacceptable against the operating record of a real
business. The write actions are not restricted on the demo — a visitor can genuinely book, cancel
and reschedule work, which is most of what there is to show — so the protection is entirely that
those writes do not survive the night.

Setting it up:

```bash
createdb turfops_demo
DATABASE_URL=postgres://…/turfops_demo npm run db:migrate
DATABASE_URL=postgres://…/turfops_demo npm run db:seed
```

Then schedule the reset. It is an authenticated route handler, not a platform primitive
(portability budget rule 3), so the same endpoint works on Vercel Cron in phase 1 and in a VPS
crontab in phase 2:

```bash
curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://demo.example/api/cron/reset-demo
```

It returns 404 without a correct `CRON_SECRET`, and an unset or placeholder secret makes the
endpoint unreachable rather than unprotected. It also prunes expired sessions on the same run.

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
