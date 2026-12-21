# Start here

Where to pick up, and what state the app is in. Keep this short. It is a jumping-off point,
not a history: detail belongs in the tickets, and the long traps list lives in
`docs/session-handoff.md`.

**Last updated:** 2026-12-21

---

## Read first, in this order

1. `CLAUDE.md`: the stack, the portability budget, the cost rules, and the job-costing spine.
2. `docs/session-handoff.md` § STANDING CONSTRAINTS: rules that the code does not show
   (no AWS, never push or deploy unless asked, stay independent of the employer). Its Indiana
   references are historical; the business is in Minnesota.
3. `notes/goals.md`: where each goal stands.
4. The ticket you are picking up, in `docs/tickets/`.

## Current state

| | |
|---|---|
| `main` | Everything below is merged locally. **Not pushed and not deployed.** |
| Live demo | https://turfops-mu.vercel.app. **Not** `turfops.vercel.app`, which is someone else's app |
| Deployed code | `7876a7c`, verified live 2026-08-31, so the live demo is behind `main` |
| Tests (2026-12-21, local) | 1919 unit (82 files) · 104 integration + 1 skipped · e2e 185+ passed, 1 failed (the S3 one, below) |
| Migrations | 15 (0000–0014). 0014 (`snow_pile_restrictions`) is on `work/2026-12-21`, not yet on `main` |
| Seed data | Fully fictional since 2026-12-11: invented towns, 555-01xx phones, pins in open water in Lake Superior. `src/db/seed/fictional.test.ts` enforces it |
| ADRs | 16 (ADR-0010 amended for Central time) |
| Tickets | 78 files, TURF-001 → TURF-078 |
| CI | `.github/workflows/verify.yml` exists |

### Done on 2026-12-21, on branch `work/2026-12-21` (local, not pushed)

- **TURF-077**: the odometer prompt is in the page flow and no longer covers stop controls on a phone.
- **TURF-072**: `e2e/seed-freshness.setup.ts` fails the e2e run once, by name, when the seed is stale.
- **TURF-037**: where snow may not be piled. Migration 0014; route row and stop on snow, office record
  unscoped, and editable on the property form.
- **TURF-063**: `extractSignedUrls` in `src/adapters/storage/`.
- **TURF-061**: `npm run smoke:photos`. Built, but **not yet run against production**.
- The landing-page smoke spec no longer races the signed-in redirect.
- **TURF-078**: the demo is seasonal. Plow nights Nov 15 – Mar 31, growing season unchanged.

### Done on 2026-10-02, waiting to deploy

- **TURF-074**: public pages, SEO, legal. Governing law is Minnesota.
- **Central time**: `BUSINESS_TIME_ZONE` defaults to `America/Chicago`. The board and crew header
  label the zone. If Vercel sets `BUSINESS_TIME_ZONE` explicitly, it overrides the default, so
  check it before deploying.
- **TURF-053/066**: "Load earlier activity" works (bounded to 200 entries).
- **TURF-067**: no copy promises agreements that do not exist. A tripwire test fires when they do.
- **TURF-014**: plow drivers record inches per push, and snow and treatment stops get their own
  note presets.
- **TURF-076**: the demo is a Twin Cities operation. Every geocodable address is real and was checked
  against the Census geocoder. The treatment round follows the month. Cold-weather de-icers added.
- **The `/costing` right-sizing sentence was missing** (on the live demo too) because a fixed swap
  date fell behind the clock-derived mows. Fixed and covered by a seed test.

### Local machine

- **Mac (since 2026-12-21):** Postgres.app on port **5432**, database `turfops`, user `andrew`, no
  password. The local `.env` points there, with generated local-only secrets. Cloned over HTTPS
  because this machine has no SSH key on GitHub.
- Windows (earlier): native PostgreSQL 18 on port 5433, matching `.env.example`.
- **S3 is unset**, so seeded photos and binder images 404 locally. That is the one e2e failure
  (`info.spec.ts` › publish control, failing on console 404s). It is environmental, not a regression.
- `*.ppk` is gitignored. `git-sourcetree-ssh.ppk` sits in the repo root and must never be committed.

## Pick up next, in order

1. **Deploy** when asked: merge `work/2026-12-21`, push `main`, deploy, call `/api/admin/migrate`
   (0012–0014 are pending in production), run `npm run smoke:photos`, then run the e2e suite against
   production with `--workers=1`.
2. **TURF-043: backups.** The scripts exist and one restore was verified. Scheduled backups and a
   restore against the business DB both need a VPS, which does not exist yet. This blocks phase 2.
3. ~~The seed mows in December.~~ Fixed in TURF-078: from Nov 15 to Mar 31 today's route is a plow
   night. After deploying it, check that the first nightly reset purges the old December mowing rows.
4. **The rest of snow:** TURF-016 (materials reconciliation), 017 (billable equipment hours),
   038 (who was driving).
5. **TURF-069: crew membership.** Unblocked, and both halves were chosen. Read the ticket's rulings
   and traps before starting.
6. Smaller open items: TURF-070, 071 (revoke old R2 tokens), 073, 075.

## Before you debug anything

- **Re-seed first** (`npm run db:seed`). The seed derives "today" when it runs, so after the date
  rolls over, every crew e2e spec fails against an empty route.
- **Anything fixed-date in the seed drifts.** Twice now, a literal date sat beside clock-derived
  rows and a feature quietly vanished as the calendar moved. Derive dates from `TODAY`.
- Confirm the live URL with `npx vercel alias ls`, not `vercel ls`.
- The full traps list is in `docs/session-handoff.md` § Traps.

## Commands

```bash
npm install
npm run db:seed          # always first
npm run verify           # unit + typecheck + lint
npm run test:db          # integration, against a scratch Postgres
npx playwright test --reporter=line
```

## Owner actions outstanding

- Make the GitHub repo public. The personal site's "read the code" links 404 until then.
- Verify `[owner's personal email]` on GitHub so commits count on the contribution graph.
- Log the Vercel CLI in on this machine (`npx vercel login`) so deploys and env checks work here.
- Add the S3 (R2) values to `.env` from your password manager if you want photos locally.
- Provision a VPS when phase 2 becomes real. It unblocks TURF-043.
- Choose the support email (TURF-075) and get the legal pages reviewed.
