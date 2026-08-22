# TURF-042: the Docker image has never been built or booted

Slice: cross-cutting — deployment. Blocking for phase 2, not for the demo.
Status: todo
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

- [ ] `npm run docker:build` completes
- [ ] `npm run docker:up` brings up app + db, and the app serves `/` on port 3000
- [ ] The `app` healthcheck reports healthy (`docker compose ps` shows `healthy`, not just `running`)
- [ ] Migrations apply against the compose Postgres, and `npm run db:seed` loads the demo data
- [ ] Sign in as both seeded roles inside the container — this exercises `AUTH_URL`, the session
      provider installed by `src/instrumentation.ts`, and cookie handling behind the container's
      hostname, none of which the host-mode dev server proves
- [ ] A photo upload with `S3_*` unset hits the in-memory fallback and logs, rather than 500ing
- [ ] README's Docker section drops the "has not yet been built or booted" caveat, and records the
      image size and cold-boot time — both are phase-2 hosting decisions and both are cheap to note

## Notes

Cheap to do and cheap to keep doing. The reason it is its own ticket rather than a line in TURF-041
is that the demo goes to Vercel, which never touches this path — so shipping the demo would
otherwise let an unverified Dockerfile ride along untested right up to the moment the business
depends on it.
