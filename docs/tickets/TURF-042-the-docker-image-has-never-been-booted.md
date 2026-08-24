# TURF-042: the Docker image has never been built or booted

Slice: cross-cutting — deployment. Blocking for phase 2, not for the demo.
Status: done — 2026-08-24
Size: S

## Why

Portability budget rule 2 says `output: 'standalone'` plus a working Dockerfile, **maintained from
day one, not retrofitted at migration time.** The Dockerfile exists, is well-commented, and is
written correctly as far as review can tell. But `docker info` failed during the 2026-08-22
deployment audit — Docker was not running on the machine — so **the image has never been built and
the container has never served a request.**

"It is maintained" is currently a claim about a file, not about an artifact. The whole point of the
rule is that the phase-2 move is a config change rather than a rewrite, and that guarantee is worth
exactly as much as the last time someone proved it.

The failure modes here are specific and none of them are visible by reading:

- `outputFileTracingRoot` is pinned precisely because Next otherwise infers a workspace root from a
  stray parent `package-lock.json` and nests the output somewhere the `COPY` does not look. The
  symptom is an image that builds fine and cannot boot, because `server.js` is not where it should
  be. The comment in `next.config.ts` says this happened.
- `sharp` on `node:22-alpine` needs `libc6-compat`, which the Dockerfile installs — untested.
- The build must not need a live database. If anything queries at module scope, `npm run build`
  fails inside the builder stage for want of `DATABASE_URL`.
- The standalone runner image has no `curl` or `wget`, which the new healthcheck already accounts
  for by using `node` — also untested.

## Acceptance criteria

- [x] `npm run docker:build` completes
- [x] `npm run docker:up` brings up app + db, and the app serves `/` on port 3000
- [x] The `app` healthcheck reports healthy (`docker compose ps` shows `healthy`, not just `running`)
- [x] Migrations apply against the compose Postgres, and `npm run db:seed` loads the demo data
- [x] Sign in as both seeded roles inside the container — this exercises `AUTH_URL`, the session
      provider installed by `src/instrumentation.ts`, and cookie handling behind the container's
      hostname, none of which the host-mode dev server proves
- [x] A photo upload with `S3_*` unset hits the in-memory fallback and logs, rather than 500ing
- [x] README's Docker section drops the "has not yet been built or booted" caveat, and records the
      image size and cold-boot time — both are phase-2 hosting decisions and both are cheap to note

## Done — 2026-08-24

The image builds, boots, and serves real requests. Portability rule 2 is now a claim about an
artifact rather than about a file.

| Measurement | Value |
|---|---|
| Image size | 234 MB |
| Cold boot to first HTTP 200 | 1.1 s |
| `sharp` on `node:22-alpine` | works — 8583 B JPEG re-encoded to 4483 B, so `libc6-compat` is right |

Everything the ticket predicted would be invisible to review turned out fine except one thing, and
that one thing was worse than any of them.

### The defect booting it found: a silent port collision

`db` published `5432:5432` on all interfaces. A developer machine very often already runs Postgres on
5432 — Homebrew, Postgres.app, another project's compose file — and **that collision does not fail.**
Docker binds `0.0.0.0:5432` while the local server holds `127.0.0.1:5432`; both succeed, and which
one a client reaches depends on address resolution. `docker compose ps` shows a healthy container the
whole time.

It misdirected a real command. A `drizzle-kit migrate` aimed at the container reached an unrelated
local Postgres instead. It wrote nothing — it failed closed on authentication, because that server
uses a different superuser than the container's `postgres` — and the container's own database was
confirmed still empty afterwards, which proves independently that nothing was applied anywhere.

**But authentication is not a control we designed.** A migration is precisely the command whose blast
radius makes "it happened to be refused" unacceptable as the safety mechanism. The right outcome is
that the wrong server is unreachable, not that it rejects us.

Fixed to `127.0.0.1:${POSTGRES_HOST_PORT:-5433}:5432`, which addresses two problems at once:

- **A different default port** removes the ambiguity. `localhost:5433` can only be the container.
- **Loopback-only binding** — the old form published a Postgres with the default password to every
  interface, so on any shared network it was reachable by anyone. On the phase-2 VPS it is worse and
  also pointless: the app reaches `db` over the compose network and needs no published port at all.

Verified after the change: `localhost:5433` reaches the container, the LAN address times out, and
5432 is unambiguously not ours. `.env.example` and both README spots updated, since a changed default
that only lives in a compose file is a trap for the next clean clone.

### What was exercised inside the container

- **Both roles sign in**, get `__Host-turfops_session`, and reach their role home. This is the
  criterion that mattered most: it exercises `AUTH_URL`, cookie handling behind the container
  hostname, and the session provider installed by `src/instrumentation.ts` under `node server.js`.
  That is a genuinely different module-loading path from Vercel's serverless isolates — where this
  exact wiring failed twice (TURF-041) — so it is worth having proven in both.
- `/board`, `/properties`, `/customers`, `/equipment`, `/info`, `/today` all render 200 with real
  seeded data (Hollen, Ridgeway, Birch, Westfield, Quaker) and **no signed-out shell**.
- The crew screen carries **no currency**, and TURF-020's crew-size stepper renders.
- **Photo upload with `S3_*` unset returns 201** through the in-memory fallback and logs
  `object storage is not configured … will NOT persist`. Degraded deliberately, not 500ing. The test
  row was deleted afterwards; the seeded 14 are intact.
- Migrations apply and the seed loads. The seed's storage-less path **says it skipped** uploading
  objects rather than silently writing rows whose URLs would 404 — TURF-044's requirement, working.
- `docker compose ps` reports `app` as **`healthy`**, so the `node`-based healthcheck is correct
  (there is no `curl` or `wget` in the runner image).

### Also worth recording

- `outputFileTracingRoot` held: `server.js` is at `/app/server.js`, exactly where the `COPY` looks.
  The failure mode the comment in `next.config.ts` warns about did not recur.
- The build needed **no** `DATABASE_URL`, confirming nothing queries at module scope.
- Compose reads `.env` by default, which on this machine holds live R2 credentials. The verification
  ran with an explicit `--env-file` holding empty `S3_*` instead — which is both how criterion 6 gets
  tested honestly and how a real deployment's secrets stay out of a test run.

## Notes

Cheap to do and cheap to keep doing. The reason it is its own ticket rather than a line in TURF-041
is that the demo goes to Vercel, which never touches this path — so shipping the demo would
otherwise let an unverified Dockerfile ride along untested right up to the moment the business
depends on it.
