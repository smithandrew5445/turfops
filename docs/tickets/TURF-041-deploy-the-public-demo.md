# TURF-041: deploy the public demo — Vercel + Neon + R2, on accounts we own

Slice: cross-cutting — deployment. This is the first time the app runs anywhere but a laptop.
Status: todo
Size: M

## Why

`npx next build` succeeds and 24 pages render against real queries, but **nothing is deployed
anywhere.** There is no remote, no `vercel.json`, and no cloud resource of any kind. The portfolio
half of this project (CLAUDE.md phase 1) is "a polished, live, demoable app", and none of that is
true while it only runs on one machine.

This ticket deploys the **public demo only** — `turfops_demo`, `NEXT_PUBLIC_DEMO_MODE=true`, nightly
reset. The business instance is deliberately not in scope: Vercel Hobby forbids commercial use, so
the deployment the owner runs their business on goes to a VPS, which is phase 2 and its own ticket.
TURF-036 already established that these must be two deployments against two databases, and that
the separation is the connection string.

## Total independence from the employer — a hard requirement

The owner's day job is at the employer, and this project must share **no account, no credential, and no
billing relationship** with them. Audited 2026-08-22; the artifact is already clean, and the
reasons are worth recording because two of them are load-bearing design decisions rather than luck:

- **Zero AWS dependencies.** Eleven runtime packages, none of them an AWS SDK.
- **The S3 adapter cannot pick up an ambient AWS identity, and this is the important one.**
  `src/adapters/storage/s3.ts` hand-rolls SigV4 with `node:crypto` and takes explicit config via
  `s3ConfigFromEnv()`, reading **only** `S3_*`. Had this used `@aws-sdk/client-s3`, its default
  credential chain would silently discover the developer's `AWS_PROFILE` — currently
  `the-employer-aws-profile` — and authenticate as the employer. That failure would be invisible until an
  object appeared in the wrong account's bucket. The adapter rule (ADR-0011) prevented a real
  incident here, not a hypothetical one.
- **Git identity is repo-local**: `[owner's personal email]`, overriding the machine global
  `andrew@employer.example`. A dedicated SSH key (`id_ed25519_turfops`, `IdentitiesOnly yes`) keeps the
  push path separate too.
- **No `employer` string in any tracked file** except a home-directory path in `.turfops/RESUME.md`.

**Every vendor below must be signed up with a personal email and a personal payment method.** The
one coupling that remains is the developer tooling: Claude Code runs through the employer's Bedrock
account, so token spend appears on their bill. That touches the conversation, not the artifact, and
nothing about it reaches the repository or the deployment.

## The stack, and why each choice avoids AWS entirely

| Concern | Choice | Why |
|---|---|---|
| Host | Vercel Hobby | ~$0/mo. Standard Node runtime only, no Vercel-only primitives (portability rule 3) |
| Postgres | Neon free tier | Plain connection string (rule 1). Pauses on inactivity — acceptable for a demo, and the reason phase 2 moves |
| Object storage | Cloudflare R2 | S3-compatible API (rule 6), so the existing adapter is unchanged. Explicitly **not** AWS S3 |
| Geocoding | US Census | Free, keyless, public domain, no commercial restriction |
| Weather | NWS/NOAA | Free, keyless, no commercial restriction |
| Cron | Vercel Cron → our route handler | The handler is authenticated and platform-agnostic; a VPS crontab calls the same URL (rule 3) |

Nothing here requires an AWS account.

## What the audit found that must be fixed first

These are real and were found by reading the config against the code, not by deploying:

1. **`docker-compose.yml` passes four environment variables; the app reads eight.** Missing:
   `CRON_SECRET`, `BUSINESS_TIME_ZONE`, `NEXT_PUBLIC_DEMO_MODE`, and all five `S3_*`. On a VPS the
   nightly reset would return 401 and photo uploads would silently land in a per-request in-memory
   store. This does not affect Vercel, which uses its own environment configuration — but it is a
   latent phase-2 defect and the file claims to serve both uses.
2. **No healthcheck on the `app` service**, only on `db`. Nothing detects or restarts a wedged
   container.
3. **The Docker image has never been built or booted.** Docker was not running on the machine
   during the audit, so portability rule 2's "maintained from day one" is currently an unverified
   claim. Not blocking for Vercel; blocking before the VPS.
4. **No backup script exists anywhere.** `sentinel` will not sign off phase 2 without a tested
   restore. Not blocking for the demo — `turfops_demo` is disposable by design, which is the entire
   point of TURF-036 — but it blocks the business instance and should not be discovered late.

Items 1 and 2 are mechanical and belong in this ticket. Items 3 and 4 are phase-2 blockers and get
their own tickets rather than being quietly folded in here.

## Acceptance criteria

- [ ] A live URL, reachable signed out, landing on the real `/` (TURF-024) rather than a redirect
- [ ] `DATABASE_URL` points at a Neon database seeded from `npm run db:seed`, **never** at anything
      named `turfops` — the reset refuses it by design, which would leave a dirty demo
- [ ] `NEXT_PUBLIC_DEMO_MODE=true`, so the banner renders and a visitor knows their writes reset
- [ ] `AUTH_SECRET` generated fresh for this deployment (`openssl rand -base64 32`), not reused
- [ ] `AUTH_URL` set to the deployed origin, or sign-in redirects break
- [ ] R2 bucket created and `S3_*` set, so photos are durable — otherwise uploads hit the
      in-memory fallback and a liability record shows an image that never resolves
- [ ] Vercel Cron calls `/api/cron/reset-demo` nightly with `CRON_SECRET`, and the reset is proven
      **against the deployed database**, not just locally
- [ ] Sign in as both seeded roles on the deployed instance and click through office and crew
- [ ] `docker-compose.yml` passes every variable the app reads, with an `app` healthcheck
- [ ] README documents the deployment: which vendor, which database, which variables, and the
      standing rule that the demo and the business never share a connection string
- [ ] No credential, account, or billing relationship shared with the employer

## Explicitly out of scope

The business instance on a VPS, TLS/reverse-proxy setup, and backup/restore. Those are phase 2.
Shipping the demo first is deliberate: it is the half that has to be *seen*, it carries no real
business data, and it forces every environment-variable and migration question into the open
against a database nobody minds breaking.

Also out: a custom domain. A `*.vercel.app` URL is a working demo; a domain is a purchase and a DNS
change that can follow without touching code.

## Notes

The demo login is printed on the landing page and the page is deliberately indexed, so **anyone who
finds the demo can write to whatever database it is connected to.** That is the whole argument of
TURF-036 and it is why the connection string, not a feature flag, is the protection. Verify the
`DATABASE_URL` before the first sign-in, not after.

Neon's free tier pauses on inactivity, so the first request after an idle period is slow. For a
demo a hiring manager opens cold, that cold start is the first impression — worth measuring once
the URL exists, and worth knowing that it is a free-tier property rather than our code.
