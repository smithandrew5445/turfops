# Start here

Where to pick up, and what state the app is in. Keep this short. It is a jumping-off point,
not a history: detail belongs in the tickets, and the long traps list lives in
`docs/session-handoff.md`.

**Last updated:** 2026-12-22

---

## Read first, in this order

1. `CLAUDE.md`: the stack, the portability budget, the cost rules, and the job-costing spine.
2. `docs/session-handoff.md` § STANDING CONSTRAINTS: rules that the code does not show
   (no AWS, never push or deploy unless asked, no employer names or personal email in the repo,
   commit with the GitHub no-reply address). Its Indiana references are historical; the business is
   in Minnesota.
3. `notes/goals.md`: where each goal stands.
4. The ticket you are picking up, in `docs/tickets/`.

## Where we left off (2026-12-22)

**Next: TURF-069, crew membership** (which employees are on which crew, and who drove which truck
on a snow night). It is unblocked and its design rulings are already in the ticket. Read the
ticket's rulings and traps, then plan it before writing code. It is the foundation for TURF-038.

**In progress on the local branch `turf-069-crew-membership`, not pushed or deployed.** Steps 1 to 5 of
the ticket's build order are done: the reset can empty a table, the roster table exists (migrations 0015 and 0016),
and the office roster screen is at `/crews`, with a lookup of who was on which truck on a day. The crew's
stop screen has an optional "Who was here?" box (migration 0017). Next is step 6, the office-only note
when the crew size and the roster disagree.

- Production does not have migrations 0015, 0016 and 0017. Apply them BEFORE deploying this code: the crew
  route reads the new `visits` column.
- `e2e/crew-size.spec.ts:171` is flaky, and was before this branch (4 of 8 runs failed on `ae7548b`): it
  waits for "Saved on this device", which can disappear before the check sees it. Not fixed yet.

## Current state

| | |
|---|---|
| Repo | https://github.com/smithandrew5445/turfops, **public** since 2026-12-22. `main` is the only branch |
| `main` | Pushed and deployed. Production runs the tip of `main` (`43bd482` at the time of writing) |
| Live demo | https://turfops-mu.vercel.app. **Not** `turfops.vercel.app`, which is someone else's app |
| Deploys | A push to `main` auto-deploys to Production through Vercel's GitHub integration |
| Tests (2026-12-22, local) | 1959 unit (86 files) · 104 integration + 1 skipped · e2e 199 passed, 1 failed (the S3 one, below) |
| Accessibility | axe scans 15 public, office and crew pages in e2e (`e2e/accessibility.spec.ts`, `e2e/a11y-public-pages.spec.ts`) and fails on any WCAG A/AA violation |
| Migrations | 15 (0000–0014), all applied in production |
| Seed data | Fully fictional, including seed keys and photo storage paths. `src/db/seed/fictional.test.ts` enforces it |
| License | All rights reserved (`LICENSE`). `package.json` says `UNLICENSED` |
| Support email | `support@andrewsmithdev.com`, an ImprovMX alias on the owner's domain. Reroute it in ImprovMX, not in code |
| Tickets | 81 files, TURF-001 → TURF-081 |

### Done 2026-12-21 → 22

- **History rewritten** (git-filter-repo, force-pushed): no employer name or internal details, no
  personal email in files, messages or author metadata, no real addresses, coordinates, phones or
  business names. Every commit is `Andrew Smith <25306751+smithandrew5445@users.noreply.github.com>`.
  **Any clone made before 2026-12-21 (the Windows machine) has the old history: re-clone, never push
  from it.**
- **Shipped and deployed:** TURF-077 (odometer prompt), 072 (seed-freshness check), 037 (where snow
  may not be piled, migration 0014), 063 (signed-URL helper), 061 (`npm run smoke:photos`, passes
  against production), 078 (seasonal demo: plow nights Nov 15 – Mar 31).
- **The nightly demo reset was failing every night since ~2026-08-31** (TURF-080): a seeded photo sat on
  a visit whose id comes from a moving date. Fixed; the reset now returns 200.
- **The reset now uploads missing seed photos** (TURF-079) **and deletes files no row references**
  (TURF-081): a demo-named bucket only, a one-hour grace period, and it refuses if a seeded key has no
  row. Storage calls in the reset retry twice on an `unavailable` result.
- Seed keys renamed away from the old real names (callahan, bexley, westfield and others).
- Legal: all-rights-reserved LICENSE, real support alias (TURF-075), privacy policy matches what the
  code does, last-updated 2026-12-22. The Vercel-logo favicon replaced with an original icon.
- Accessibility: subtle text colour fixed to pass WCAG AA, plus small targets and list markup.

### Local machine

- **Mac:** Postgres.app on port **5432**, database `turfops`, user `andrew`, no password. The local
  `.env` points there, with generated local-only secrets. Cloned over HTTPS because this machine has
  no SSH key on GitHub. Repo-local git identity is set to the no-reply address.
- **Vercel CLI** is logged in and the folder is linked (`.vercel/`, gitignored).
- **S3 is unset locally**, so seeded photos and binder images 404 here. That is the one e2e failure
  (`info.spec.ts` › publish control, failing on console 404s). It is environmental, not a regression.
- Production's `CRON_SECRET` is Sensitive in Vercel and cannot be read back. To run the reset or the
  migrate endpoint by hand, the owner pastes it into a scratch file for the session and it is deleted
  afterwards.

## Pick up next, in order

1. **TURF-069: crew membership.** See "Where we left off".
2. **The rest of snow:** TURF-038 (who was driving), 017 (billable equipment hours), 016 (materials
   purchase reconciliation).
3. **Small fixes:** TURF-026 (a rejected write cannot be cleared), 070 (quantity with no product is
   invisible to the no-salt report), 073 (oversized upload has no error body on Vercel), 057.
4. **Before phase 2:** TURF-043 (scheduled backups need the VPS), TURF-035 (licence and insurance
   expiry).
5. **Later:** TURF-029/030 (equipment per visit, hour meters), 025, 040, 015, and the partial
   leftovers 018, 019, 049, 050, 056.

## Before you debug anything

- **Re-seed first** (`npm run db:seed`). The seed derives "today" when it runs, so after the date
  rolls over, every crew e2e spec fails against an empty route. The seed-freshness setup step says so
  by name.
- **Anything fixed-date in the seed drifts.** Three times now, a literal or date-derived key sat beside
  clock-derived rows and something broke as the calendar moved. Derive dates from `TODAY`, and keep
  ids stable when dates move.
- Confirm the live URL with `npx vercel alias ls`, not `vercel ls`.
- The full traps list is in `docs/session-handoff.md` § Traps.

## Commands

```bash
npm install
npm run db:seed          # always first
npm run verify           # unit + typecheck + lint
npm run test:db          # integration, against a scratch Postgres
npx playwright test --reporter=line
DEMO_OFFICE_EMAIL=demo.office@turfops.example DEMO_OFFICE_PASSWORD=demo-office-2026 npm run smoke:photos
```

## Owner actions outstanding

- Turn on **push protection** for secret scanning (Settings → Advanced Security). Secret scanning and
  Dependabot security updates are already on.
- Add the S3 (R2) values to `.env` from your password manager if you want photos locally.
- Provision a VPS when phase 2 becomes real. It unblocks TURF-043.
- Optional, set aside for now: revoke the old R2 tokens (TURF-071), and ask GitHub Support to purge
  the pre-rewrite commits from its caches.
