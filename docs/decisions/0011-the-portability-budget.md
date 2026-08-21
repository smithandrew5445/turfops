# ADR-0011: The portability budget as a standing constraint

Date: 2026-08-21
Status: Accepted

## Context

This project has two phases and they have incompatible hosting requirements.

**Phase 1** is a portfolio piece: live, demoable, and it must cost nothing. Vercel Hobby, a
free Postgres tier, and Cloudflare R2 get that to about **$0/mo plus a domain**.

**Phase 2** is the tool the owner runs the business on. Two facts make it mandatory rather than
aspirational: **Vercel's Hobby tier forbids commercial use**, and **free Postgres tiers pause
on inactivity** — a crew tapping "complete" at 6am does not wait for a cold database. Target
there is a small VPS running the Docker image, about **$8/mo (~$95/yr)**.

So the move off the free tier is **inevitable and dated**. The only open question is whether it
is a config change or a rewrite. A project that adopts platform primitives freely for a year
discovers the answer is "rewrite" at exactly the moment it starts mattering.

Naming the constraint up front, with a dollar figure attached, is cheaper than discovering it.

## Decision

A standing architectural constraint, binding on every agent and every commit. Six rules:

1. **Plain Postgres only.** A standard connection string, standard SQL through Drizzle. No
   platform-proprietary database driver, no HTTP-over-SQL client, no edge-database shim.
2. **`output: 'standalone'` plus a working Dockerfile, maintained from day one.** Not written
   at migration time.
3. **No platform-only primitives.** Standard Node runtime, never edge. No platform KV, blob
   store, or cron. **Cron is an authenticated route handler** any scheduler can hit — a shared
   secret in `CRON_SECRET`.
4. **Self-hostable auth as a library**, never per-user vendor pricing. Better Auth runs in this
   process against our own tables.
5. **Every paid external service behind an interface we own** — maps, geocoding, SMS, email,
   weather, storage. Swapping a vendor touches exactly one file. See `docs/adapters.md`.
6. **S3-compatible storage API only.** R2 in phase 1, MinIO on a VPS in phase 2, same interface
   and the same stored `storage_key` values.

And the enforcement rule that makes the other six real:

> **Reject any dependency that cannot be swapped without touching business logic.**

Applied, not aspirational. Concrete consequences already in the tree:

- `next.config.ts` sets `output: 'standalone'` and pins `outputFileTracingRoot`. Without the
  pin, Next walks up looking for a workspace root and a stray parent `package-lock.json`
  silently nests the output under the inferred path — so `.next/standalone/server.js` is
  missing and the Docker `COPY` produces an image that cannot boot.
- `docker-compose.yml` serves **both** the local development database and the phase-2
  deployment, deliberately the same file. Proving the image runs outside the platform is a
  daily activity, not a migration task.
- `src/adapters/storage/s3.ts` implements SigV4 **by hand**, about 60 lines, rather than taking
  `@aws-sdk/client-s3` — ~15MB and dozens of transitive packages into a standalone image, for
  four operations against a signing algorithm frozen since 2012. It also makes the portability
  promise literal: there is no vendor SDK to swap, only an endpoint and a credential pair. (The
  documented exit condition: if this ever needs multipart upload, resumable transfer, or bucket
  administration, take the SDK. Photos are ~300KB after compression, far under the 5MB
  multipart threshold.)
- The cost rules follow from rule 5 and pick free, keyless, commercially-unrestricted vendors
  where they exist: US Census Geocoder (ADR-0007), NWS/NOAA (ADR-0008), MapLibre + OSM tiles
  and manual route sequencing (ADR-0009).

## Consequences

- The phase-2 move is a `docker compose up`, a connection string, and a DNS record. That is the
  entire payoff, and it is the difference between a $95/yr tool and a rewrite.
- **This is the one place YAGNI is deliberately overruled.** Four adapter interfaces exist for
  capabilities with one implementation each — normally premature abstraction. They are justified
  by a *known, dated* second implementation, which is the specific condition that makes an
  abstraction earn its keep. `scope-warden` does not get to cut them; anything without that
  justification still gets cut.
- Real ergonomic cost. Hand-rolled SigV4, a hand-narrowed Census response with no published
  type, a keyless federal weather API that is markedly less pleasant than the non-commercial
  alternative. Each is a small, contained tax paid in a vendor file.
- Some platform conveniences are simply unavailable: image optimization tied to the platform,
  edge middleware, instant rollbacks, platform analytics. Accepted.
- Standard Node runtime means no edge-runtime performance wins. Irrelevant at this scale —
  roughly 150 properties and a handful of concurrent users.
- The Dockerfile has to keep working, which means it has to be built. A broken image discovered
  at migration time is the exact failure this ADR prevents, so `npm run docker:build` is part of
  keeping the tree honest.

## Rejected

- **Optimize for the free tier now, port later.** The port is dated. "Later" is the day the
  business depends on the software, which is the worst possible week to be rewriting the data
  layer.
- **Skip phase 1 and self-host from day one.** Loses the free, live, demoable portfolio artifact
  — which is half the point of the project.
- **A platform-proprietary Postgres driver** — faster cold starts, and it makes rule 1 a lie.
- **Vendor KV / blob / cron primitives** — each individually small, collectively the rewrite.
- **Abstracting things with no second implementation in view** — Drizzle is not wrapped in a
  repository pattern, and Next.js is not abstracted. Rule 5 is scoped to *paid external
  services*, which is where the dated second implementation actually exists.
