# src/db — Postgres access via Drizzle

`bedrock` owns the contents of `schema/`. Do not design tables here without it.

- `schema/` — Drizzle table definitions. One file per feature area.
- `queries/` — reusable read functions called by Server Components and actions.
- `client.ts` — the connection, created once from `DATABASE_URL`.
- `seed/` — the demo dataset (TURF-012). `npm run db:seed`, after `npm run db:migrate`.

## Seeding

```
npm run db:migrate && npm run db:seed
```

Idempotent — re-running is safe and produces byte-identical rows (deterministic UUIDv5 ids;
see `seed/ids.ts` for why that rather than natural-key upserts). It never deletes, so a row you
created by hand in the UI survives a re-seed.

Demo credentials are documented in `seed/accounts.ts`. Photo rows carry object keys that 404
until a bucket is populated; the read path degrades to no thumbnail, which is expected.

## Belongs here

Table definitions, migrations config, indexes, and query functions. Types are **derived**
from the schema (`type Visit = InferSelectModel<typeof visits>`), never duplicated by hand.

## Must NOT import this

`src/domain/**`. Domain functions take data as arguments and return data; they never reach
for a connection. That is what makes them testable without a database.

`src/components/**` must not import this either — no data fetching in components. Pass data
down from a Server Component.

## Rules — portability budget

- **Plain Postgres only.** Standard connection string, standard SQL through Drizzle. No
  vendor-proprietary database APIs or platform-specific query layers. The database must run
  identically on a free tier, a VPS, and a laptop.
- Parameterized queries only. Never string-concatenated SQL.
- Money as `bigint` microdollars (1 dollar = 1e6). int4 overflows at $2,147.48. Timestamps always `timestamptz` — crews work across DST
  boundaries and 4am snow events.
- No repository pattern over Drizzle. Drizzle *is* the abstraction (ADR-0001).
