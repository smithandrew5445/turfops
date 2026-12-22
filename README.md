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

## Picking this up

**Start with [`docs/session-handoff.md`](docs/session-handoff.md)** — current state, what to do first,
and the traps that cost time last session. The live demo is **https://turfops-mu.vercel.app**
(`turfops.vercel.app` is an unrelated app that owns that name).

## Current status — honest version

Slice 1's spine (property record + visit tracking) is built end to end, and Slice 2's
equipment record has readers and write paths. What that means concretely:

| Area | State |
|---|---|
| Schema | Customers, properties, divisions, crews, visits, photos, equipment, crew-equipment assignments, auth tables. Eight migrations in `drizzle/`, `0000_slice1_core_schema.sql` through `0007_striped_gunslinger.sql` (crew size, TURF-020). `drizzle-kit check` reports no drift. |
| Domain logic | Visit status transitions, money, date/time, `Result` — 1394 unit tests in 43 files, plus 36 integration tests against real Postgres and object storage. |
| Authorization | Role model, permissions, guards, route policy: **written and tested.** |
| Authentication | **Wired.** Better Auth, email + password, real sessions. Both demo logins work. |
| Screens | 24 pages and 3 route handlers. Landing, sign-in, the crew day route, the office day board, and full list/create/edit paths for customers, properties and equipment. Every app screen reads real queries. |
| Equipment (Slice 2) | **Has readers.** `/equipment`, `/equipment/new`, `/equipment/[id]/edit`, and an assignment history at `/equipment/[id]/assignments` (TURF-032, TURF-033). |
| Write paths | Crew Complete/Skip persists through a durable offline outbox and survives a reload (TURF-013). `createVisit` has a route (`/properties/[id]/visits/new`) and the office crew-note edit persists through `updateCrewNotes`. |
| Photo upload | **Built** (TURF-022). `uploadVisitPhoto` behind a multipart route handler at `/api/photos`, resized and re-encoded through the `ImageTranscoder` adapter (sharp). |
| Offline shell | **Built** (TURF-027). A hand-written `public/sw.js`, registered from `/today` only, so the crew screen boots with the radio off. |
| Adapters | Geocoder (US Census, called from `createProperty`), storage (S3-compatible, hand-signed SigV4) plus an image transcoder (sharp). The `Notifier` interface and its email/push channel split exist; no real email transport is wired yet (TURF-019). No weather adapter yet. |
| Seed data | **Built and working** (`src/db/seed/`, `npm run db:seed`), with a separate destructive reset (`npm run db:reset-demo`). |

### Scope, stated plainly

There are **27 routable files under `src/app`** — 24 pages and 3 route handlers:

| Route | What it is |
|---|---|
| `/` | Landing page, reachable signed out |
| `/sign-in` | Real sign-in, either demo account |
| `/today` | Crew day route (mobile) |
| `/board` | Office day board, the office role's home |
| `/properties`, `/properties/new`, `/properties/[id]`, `/properties/[id]/edit` | Office master address list and the property record |
| `/properties/[id]/visits/new` | Book a one-off job (TURF-008) |
| `/customers`, `/customers/new`, `/customers/[id]`, `/customers/[id]/edit` | The billing entity (TURF-009) |
| `/equipment`, `/equipment/new`, `/equipment/[id]/edit`, `/equipment/[id]/assignments` | The fleet record and its assignment history |
| `/info`, `/info/new`, `/info/categories`, `/info/[slug]`, `/info/[slug]/edit` | The information section, office-authored (Slice 3) |
| `/today/info`, `/today/info/[slug]` | The same articles, crew-facing and offline-readable |
| `/api/auth/[...all]` | Better Auth, which guards itself |
| `/api/photos` | Multipart photo upload (TURF-022) |
| `/api/cron/reset-demo` | The authenticated nightly demo reset (TURF-036) |
| `/api/admin/migrate` | Authenticated, applies pending migrations. See "Applying migrations after a deploy" below |

What is still missing is named in the roadmap rather than here: no weather adapter, no
invoicing, no snow-event capture, and password reset is off (TURF-019).

**The demo is deployed at `turfops-mu.vercel.app`** — note the `-mu`, because `turfops.vercel.app`
is an unrelated app that owns that name. The project's alias is only visible from
`npx vercel alias ls`; `npx vercel ls` prints protected deployment URLs that 302.

### Applying migrations after a deploy

**A deploy does not migrate by itself, deliberately** — but there is now one command that does it,
and it works identically on Vercel and on a phase-2 VPS.

Why this matters, because it already bit: migration 0009 sat on `main` for four days while the
deployed database had nine of ten applied. Every check was green and truthful the whole time — the
unit suite never opens a database, the integration suite replays migrations into a *scratch*
database (so the schema was proven correct while being absent from the real one), and
`drizzle-kit check` only compares `schema.ts` to the files on disk. None of them asks *"has the
deployed database had these applied?"*, because answering that needs a connection to the real
database. It was found when a seed run failed on a missing table.

**After merging anything under `drizzle/`:**

```bash
curl -X POST https://<the-deployment>/api/admin/migrate \
  -H "Authorization: Bearer $CRON_SECRET"
```

It replies with what it did — `{"status":"already-up-to-date"}` on most deploys, or
`{"status":"migrated","applied":["0009_equipment_daily_logs.sql"]}` when there was work. Idempotent
by the ledger, so calling it twice is safe and calling it on every deploy is the intended usage.

An **authenticated route handler**, not a build step, per the portability budget's rule 3 — the same
shape as `/api/cron/reset-demo`. One endpoint behind a Vercel deploy hook in phase 1 and behind
`curl` in a VPS crontab in phase 2, with no platform primitive in between. It uses
`drizzle-orm/postgres-js/migrator` rather than the drizzle-kit CLI because `drizzle-orm` is a
production dependency and `drizzle-kit` is dev-only; the two write the identical sha256 ledger, which
`integration/migrate-endpoint.test.ts` asserts hash for hash so they cannot drift apart.

**The local equivalents**, for a database you have a connection string to:

```bash
DATABASE_URL=<the database> npm run db:migrate        # drizzle-kit, applies
DATABASE_URL=<the database> npm run db:check-applied  # read-only, names what is missing
```

`db:check-applied` is the guard rather than the fix: it compares `drizzle/` against what the database
has actually applied and names any that are missing, and it applies nothing.

**One trap, recorded because it cost real time.** If you ever repair `drizzle.__drizzle_migrations`
by hand, derive both the hash and `created_at` from the files — never retype them. The migrator
selects by `max(created_at)`, so a row restored with the *previous* migration's timestamp makes the
newest migration look unapplied, and the endpoint then tries to replay DDL that already exists. It
fails loudly rather than corrupting anything, which is correct, but the error names a constraint
rather than the real cause:

```bash
# hash and timestamp both derived, never typed
shasum -a 256 drizzle/0009_*.sql
python3 -c "import json;print([e['when'] for e in json.load(open('drizzle/meta/_journal.json'))['entries'] if e['tag']=='0009_equipment_daily_logs'][0])"
```

`/` is a real landing page as of TURF-024 — the problem statement, the demo credentials, and an
honest status, because it is the first unauthenticated screen anyone sees. It is now declared
public in `src/lib/auth/route-policy.ts`, so a signed-out visitor reaches it instead of being
redirected to `/sign-in?next=/`.

`/today` is a deliberate substitution for the `/field/visits/[id]` route TURF-007
specified — a crew works a day, not a URL — and TURF-023 records it. `/board` is the office
counterpart and the office role's post-sign-in home, named `/board` rather than `/dashboard`
because "dashboard" names a genre of screen rather than a job.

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

**No screenshot here yet.** The screens render on real seeded data, so this is a gap in the
README rather than a gap in the app. The clickable HTML wireframes in `wireframes/` are the
visual artifact that exists in the meantime — open `wireframes/index.html` in a browser. They
run ahead of the code: several, including the invoicing and quote screens, have no route behind
them yet.

## Stack

Next.js 16 (App Router) · TypeScript strict · Tailwind v4 + shadcn/ui conventions ·
Postgres 17 · Drizzle ORM · Better Auth · Zod v4 · Vitest · Playwright · S3-compatible
object storage.

**Next 16, not 15.** Upgraded to clear three high-severity CVEs in sharp/libvips whose only
fix was the major bump. `eslint-config-next` ships native flat config on 16 and must not be
wrapped in `FlatCompat`.

Image resizing goes through `sharp`, which arrives as Next's own dependency rather than a direct
one. It is reached from exactly one file (`src/adapters/storage/sharp-transcoder.ts`) behind the
`ImageTranscoder` interface, and via a dynamic `import()` — a static import of a native binding
would be resolved by anything that transitively imports the upload action, including the tests
that use the fake. S3 request signing is hand-written SigV4 rather than `@aws-sdk/client-s3`.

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
npm run db:up                 # starts Postgres 17 in Docker on 127.0.0.1:5433 (see below)
npm run db:migrate            # applies every migration in drizzle/
npm run db:seed               # loads the demo dataset
npm run dev                   # http://localhost:3000
```

`npm run db:up` brings up only the `db` service from `docker-compose.yml`, so `npm run dev`
runs on the host against a containerized database — the normal development loop.

**It publishes on `127.0.0.1:5433`, not 5432**, because a machine that already runs Postgres on the
conventional port produces a collision that does *not* fail loudly — both servers bind and a
connection string naming `localhost:5432` may address the wrong one. `POSTGRES_HOST_PORT=5432`
overrides it. See the Docker section for the migration this actually misdirected.

`.env` needs a real `AUTH_SECRET` — Better Auth signs the session cookie with it, so sign-in
fails without one:

```bash
openssl rand -base64 32
```

Geocoding (US Census) needs **no credentials**, and neither will weather (NWS/NOAA) when it is
built — that is why both were chosen (ADR-0007, ADR-0008). S3 storage credentials are optional: with `S3_*` unset, photo
upload falls back to the in-memory fake file store, so the pipeline is exercisable without an
account. The fake is per-request and therefore forgets: the photo row is written, the object is
not durable, and the page renders a photo with no URL. Durable uploads need real credentials.

`BUSINESS_TIME_ZONE` defaults to `America/New_York` and is read only by
`src/lib/datetime.ts`. Every date and time in the app renders in that zone rather than the
viewer's (ADR-0010).

### Demo data

```bash
npm run db:seed        # tsx src/db/seed/index.ts — run after db:migrate
```

It reads `.env` itself (`--env-file-if-exists`), so it needs no exported `DATABASE_URL`.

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

### The demo database and the reset

**A separate `turfops_demo` database exists, and `npm run db:reset-demo` works end to end
against it.** That is the mechanism the two-database rule below rests on, so it is worth stating
what it actually does rather than what it is meant to do.

It runs in two halves inside one transaction, because a visitor can degrade the demo in two
different ways and only one of them is a new row:

1. **Purge** — delete every row in a visitor-writable table whose id is not one the seed owns.
   That is the customer they invented and the visit they booked.
2. **Restore** — re-upsert the seed's own rows over whatever the visitor left in them. That is
   the crew note they rewrote and the visit they cancelled. No delete can fix these: the row is
   supposed to be there, it is the columns that are wrong.

Both halves are verified against real Postgres. A hand-created customer row and defaced crew
notes on 1418 Kestrel Ridge Ln were each fully repaired by one reset.

Purge before restore, in one transaction, because a purge that committed alone would leave the
demo emptier than either state.

The name check is the **first statement** in `src/db/destructive/reset-demo.ts`, before the pool
is touched — `db` is a lazy proxy, so a refused run opens no connection at all. Pointed at
`turfops` the script exits non-zero having connected to nothing; pointed at `turfops_demo` it
runs. Both directions are exercised, not assumed.

**The demo deployment must point `DATABASE_URL` at `turfops_demo`.** Pointed at the business
database, the nightly reset simply never runs — a dirty demo, not lost business data.

What the seed loads: 3 divisions, 2 crews, 10 customers (one suspended for non-payment, one
inactive after the 2025 season), 16 properties, 71 visits, 185 status events, 14 photo rows,
3 cross-crew assists, 16 equipment records, 10 crew-equipment assignments, and 2 user accounts.

It is shaped for the demo rather than for volume:

- **"Today" is the server's date in `BUSINESS_TIME_ZONE`**, not a literal (`TODAY` in
  `src/db/seed/data.ts`). The crew screen reads today from the same clock, so any fixed date
  would leave `/today` empty within a day. TODAY carries a full route across both crews with
  exactly one visit `in_progress` — completed stops, one in flight, and stops still ahead. The
  seed *keys* still spell `2026-08-21`; that is deliberate and must not be "fixed", because every
  id is a UUIDv5 of its key and renaming one orphans the row it upserts.
- **One property has 30 visits**, so the property record's "Load earlier activity" pagination
  is demoable rather than theoretical — the thread caps at 25.
- Seeded photo rows carry object keys with no object behind them, so they render as a photo with
  no URL. That is expected, and it is the same degraded path the fake file store produces.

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
- `/today` — field route screen (mobile). A full day of stops on the seeded "today", one
  `in_progress`. One stop is the suspended account: the hold renders and **Start** is absent, with
  no money on the screen. Reopens with the radio off, from `public/sw.js`.
- `/board` — the office day board (desktop), where an office sign-in lands.
- `/properties` — office master address list (desktop). Colour-coded by crew, two filter axes as
  plain links, no revenue column. Office only.
- `/properties/<id>` — office property record (desktop). **Property URLs are UUIDs**, not slugs;
  derive them with `propertyId('hollen-ridgeway')` from `src/db/seed/data.ts` rather than typing
  one, or just click through from `/properties`.
- `/customers`, `/equipment` — the billing entity and the fleet, both office-only.

Signed out, `src/proxy.ts` redirects to `/sign-in?next=<path>` rather than rendering an error.
That is correct behavior, not a bug: the guards deny before any query runs.

## Checks

```bash
npm run typecheck      # tsc --noEmit
npm run lint           # eslint (flat config, native to Next 16)
npm test               # vitest run — 1391 unit tests in 43 files, ~2s
npm run test:watch     # vitest in watch mode
npm run test:db        # vitest against REAL Postgres + object storage — 36 integration tests
npm run test:e2e       # playwright; starts `npm run dev` itself if needed
```

The e2e suite currently reports **116 passed, 0 failed**.

### `npm run test:db` is a pre-merge step

**Run it before merging anything that touches `src/db/schema/` or adds a migration.** There is no
CI yet, so this README is the gate.

It answers the one question the 1391 unit tests structurally cannot. They mock the database, so they
prove "my code does what I told it to" and can never prove "Postgres will accept this" — **a mock
cannot see a check constraint, a unique index, or a column default.** Three defects shipped through
a green suite for exactly that reason (TURF-034):

1. `createVisit` wrote `assigned_crew` without `crew_id`, violating a constraint a later migration
   added. Every visit creation would have failed in production; 910 tests were green.
2. A duplicate equipment name returned a 500 instead of an inline error — the driver puts its error
   code on `.cause`, and the unit test asserted against a hand-built error of the wrong shape.
3. `customers.invoice_delivery_method` defaulted to a value its own check constraint forbade, making
   a name-only insert impossible — the precise thing TURF-009's design rests on.

Each has a regression test here, asserted **in both directions** so a repair cannot quietly remove
the safeguard it was working around. A generic sweep additionally proves every table can be
inserted into using its own defaults, so a table added in a future slice is covered the day it
exists rather than the day someone remembers to write a test.

It is a separate config (`vitest.integration.config.mts`) rather than a second `include`, on
purpose: the unit suite runs in ~2s and that speed is why it gets run on every change. This suite
creates a database and replays every migration — folding it in would make the fast loop slow, and a
slow loop is one people stop running.

It also carries **one test that is not about the database at all**: a real round-trip against the
configured object storage bucket — write, sign a URL, fetch it over HTTP, compare the bytes, delete.
It lives here because it answers the same kind of question (will the external system actually accept
this?) and because every failure mode is *silent* in the running app: `/api/photos` falls back to a
per-request in-memory store when `S3_ENDPOINT` is empty, and the property page drops photo URLs it
cannot sign. Both degradations are deliberate, and both mean a wrong secret, a token scoped to the
wrong bucket, and a typo'd endpoint all present identically as "photos never appear" — discovered
long after upload, against a liability record where a missing photo reads as lost evidence. The test
skips when `S3_*` is unset, since storage-less is a supported state.

Mechanics: it creates its own scratch database (`turfops_integration_scratch`), replays all
migrations from empty — **which is a migration test in its own right**, since `drizzle-kit check`
catches schema drift but not a migration that cannot execute — and drops it at the end. Every test
runs inside a transaction that always rolls back, so no test can pass because another left a row
behind. It derives its connection from `DATABASE_URL` by swapping only the database name, and
**refuses by name to run against `turfops` or `turfops_demo`**.

Playwright runs four projects: `setup` (signs in through the real form once per role and saves
the session), `office-desktop` (Desktop Chrome), `field-mobile` (Pixel 7), and `signed-out`.
Crew screens are mobile-first, so they get their own project rather than a desktop run at a
narrow viewport. `signed-out` exists because the sign-in page and the denied states must run with
no `storageState` — inside an authenticated project they would be redirected straight off the page
under test. Set `E2E_BASE_URL` to test an already-running server instead of letting Playwright
start one.

Unit tests are colocated (`money.ts` beside `money.test.ts`). End-to-end tests live in
`e2e/`. Adapters ship a `fake.ts`, so no test hits the network or spends money.

## Database commands

```bash
npm run db:up          # docker compose up -d db
npm run db:generate    # drizzle-kit generate — new migration from schema changes
npm run db:migrate     # drizzle-kit migrate — apply pending migrations
npm run db:check-applied  # does DATABASE_URL actually have them all? read-only, applies nothing
npm run db:seed        # load the demo dataset, idempotent — restores seeded rows, deletes nothing
npm run db:reset-demo  # DESTRUCTIVE: deletes non-seeded rows, then restores the demo. Demo DB only
npm run db:push        # drizzle-kit push — schema straight to DB, development only
npm run db:studio      # drizzle-kit studio
```

### Backup and restore

```bash
# The client must be at least as new as the server. Neon runs PG 18; if PATH gives you an
# older pg_dump the script says so and names the fix rather than letting pg_dump abort opaquely.
PG_BIN_DIR=/opt/homebrew/opt/postgresql@18/bin npm run db:backup
PG_BIN_DIR=/opt/homebrew/opt/postgresql@18/bin npm run db:restore-check
```

`db:backup` writes a `pg_dump` custom-format archive plus a manifest (versions, sha256, exact row
counts) into gitignored `.backups/`. `db:restore-check` restores the newest archive into
`turfops_restore_scratch` and **compares it against the live database** — row counts per table,
`bigint` money values compared as text, `timestamptz` values to the microsecond, and the check
constraint count. It exits non-zero on any mismatch.

A backup that has never been restored is not a backup, it is a file. See
`docs/backup-and-restore.md` for the retention reasoning, the R2 bucket-lock decision, the crontab,
and the log of restores that were actually performed.

## Docker and the standalone build

The Docker image is maintained from day one, not retrofitted at migration time — that is
rule 2 of the portability budget (ADR-0011).

`next.config.ts` sets `output: 'standalone'`, which emits `.next/standalone/server.js` plus
only the `node_modules` actually reached. `outputFileTracingRoot` is pinned to the project
directory: Next otherwise walks up looking for a workspace root, and a stray
`package-lock.json` in a parent directory silently nests the output under the inferred path,
producing an image that cannot boot.

**`output: 'standalone'` and `outputFileTracingRoot` are applied everywhere EXCEPT on Vercel's own
builder**, gated on `process.env.VERCEL === '1'`. Vercel injects its own configuration during
`vercel build` ("Applying modifyConfig from Vercel" in the log) and packages for its serverless
runtime; our two settings then describe a different output layout than its packaging step looks for,
and the build dies at the very last step with `ENOENT: .next/next-server.js.nft.json` — after
compiling, typechecking and prerendering every page successfully, which makes it read like a Next bug
rather than a config conflict.

This does not weaken portability rule 2. The Docker image is built from this same config by
`npm run docker:build`, where `VERCEL` is unset, so the standalone bundle is still produced and still
the artifact phase 2 deploys. What is skipped is asking Vercel to emit an artifact Vercel does not
use. Verified both ways: a plain `next build` still writes `.next/standalone/server.js`, and
`VERCEL=1 next build` succeeds without it.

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

**Compose does not forward the host's environment**, so every variable the app reads must be listed
explicitly under the `app` service. It previously listed four while the app read eight, and each of
the missing ones failed *silently*: the nightly reset would 401 for want of `CRON_SECRET`, dates
would render in the wrong zone from a plausible-but-wrong default, and photo uploads would land in a
per-request in-memory store while the app looked healthy. Cross-check with
`grep -rho 'process\.env\.[A-Z_]*' src/` when adding one.

The `app` service also has its own healthcheck, because `restart: unless-stopped` only catches a
process that *exits* — not one still listening and unable to serve. It requests `/` (public and
static, so no session or database needed) using `node`, since neither `curl` nor `wget` exists in the
standalone runner image. Deliberately not a route that queries: this answers "is the app serving",
and `db` has its own check. Conflating them would restart the app for a database fault that
restarting cannot fix.

### Verified, not just written — 2026-08-24 (TURF-042)

The image has now been built and booted, and the container has served real requests. Portability
rule 2 is a claim about an artifact rather than about a file.

| Measurement | Value |
|---|---|
| Image size | **234 MB** (`node:22-alpine`, standalone output) |
| Cold boot to first HTTP 200 | **1.1 s** |
| Restore-relevant: `sharp` inside Alpine | works — 8583 B JPEG re-encoded to 4483 B |

What was exercised inside the container, none of which the host dev server proves:

- Both seeded roles **sign in**, get a session cookie, and reach their role home. That exercises
  `AUTH_URL`, cookie handling behind the container hostname, and the session provider installed by
  `src/instrumentation.ts` under `node server.js` — a genuinely different module-loading path from
  Vercel's serverless isolates, which is where the same wiring failed before (TURF-041).
- `/board`, `/properties`, `/customers`, `/equipment`, `/info` and `/today` all render **200 with
  real seeded data** and no signed-out shell.
- The crew screen carries **no currency**, and the TURF-020 crew-size stepper renders.
- A photo upload with `S3_*` **unset** returns **201** through the in-memory fallback and logs
  `object storage is not configured … will NOT persist` — degraded deliberately rather than 500ing.
- Migrations apply and `db:seed` loads the demo dataset against the compose Postgres. The seed's
  storage-less path reports that it **skipped** uploading objects rather than silently writing rows
  whose URLs would 404 (TURF-044).
- `docker compose ps` reports the `app` service **`healthy`**, not merely `running`.

**One real defect was found by booting it, and it is the reason this ticket existed.** The `db`
service published `5432:5432` on all interfaces. A developer machine very often already runs Postgres
on 5432, and that collision does not fail loudly — both servers bind, and a connection string naming
`localhost:5432` may reach the wrong one. It did: a `drizzle-kit migrate` intended for the container
reached an unrelated local server and was stopped only by an authentication failure, which is luck
rather than a control. A migration is exactly the command whose blast radius makes "it happened to be
refused" unacceptable as the safety mechanism.

Now `127.0.0.1:${POSTGRES_HOST_PORT:-5433}:5432` — a different default port, bound to loopback only.
Verified after the change: `localhost:5433` reaches the container, the LAN address does not reach it
at all, and 5432 is unambiguously not ours. Set `POSTGRES_HOST_PORT=5432` for the conventional port
if nothing else holds it.

## Hosting

- **Phase 1:** Vercel Hobby + Neon free tier + Cloudflare R2 — about $0/mo plus a domain.
  Not yet deployed; TURF-041 is the ticket.
- **Phase 2:** a small VPS running the Docker image — about $8/mo.

### Every vendor is on an account we own, and no AWS

This project shares **no vendor account, no credential, no remote, and no deployed resource** with
the developer's day job. That is a hard requirement, and one piece of it is load-bearing rather than
incidental:

**`src/adapters/storage/s3.ts` hand-rolls SigV4 with `node:crypto` and reads only `S3_*`.** It takes
explicit configuration and consults nothing else, so it cannot pick up an ambient AWS identity. An
AWS SDK would: its default credential chain discovers `AWS_PROFILE` from the shell, and on a work
machine that profile is frequently an employer's. The upload would succeed, authenticated as the
wrong account, with no error anywhere — you would find out when an object appeared in someone else's
bucket. The adapter rule (ADR-0011) prevented a real incident here, not a hypothetical one.

Hence **Cloudflare R2, not AWS S3** — S3-compatible API (portability rule 6), so the choice costs
nothing in code. Geocoding (US Census) and weather (NWS/NOAA) are free and keyless, so there is no
third account to create. Git identity is repo-local with a dedicated SSH key, so the push path is
separate too; verified across all commits, every author and committer is the personal identity.

**Developer tooling is deliberately exempt.** The AI coding assistant runs on an employer-provided
inference account. That is a settled decision, not an oversight: an authoring tool leaves no trace in
the artifact, whereas a vendor account or a credential does. The rule above governs what this
repository contains and what the deployment touches.

### Two databases, and this is not optional

**The public demo deployment and the business deployment use different connection strings,
pointing at different databases.** They are the same code and the same image; only
`DATABASE_URL` differs.

| Deployment | `DATABASE_URL` database | `NEXT_PUBLIC_DEMO_MODE` | Nightly `db:reset-demo` |
|---|---|---|---|
| Public demo | `turfops_demo` | `true` | yes |
| The business | `turfops` | unset | **never — it is refused** |

`turfops_demo` exists and the reset runs against it — see **The demo database and the reset**
above for what it repairs and how the refusal is enforced.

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
DATABASE_URL=postgres://…/turfops_demo npm run db:reset-demo   # verify the reset before trusting it
```

`turfops_demo` exists locally and the reset is verified against it in both directions: it repairs
a database a visitor has written to, and it refuses `turfops` outright.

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
| `docs/backup-and-restore.md` | The dump/restore scripts, retention, and the log of verified restores |
| `docs/decisions/` | Architecture decision records |
| `docs/tickets/` | `TURF-<n>` tickets, committed with the code |
| `docs/case-study.md` | The portfolio write-up |
| `wireframes/` | Clickable HTML wireframes, some ahead of the code |

## License

All rights reserved. The source is published to be read, not reused; see [`LICENSE`](LICENSE).
Third-party dependencies keep their own licenses.
