# Start here

Where to pick up, and what state the app is in. Keep this short. It is a jumping-off point,
not a history: detail belongs in the tickets, and the long traps list lives in
`docs/session-handoff.md`.

**Last updated:** 2026-12-30

---

## Read first, in this order

1. `CLAUDE.md`: the stack, the portability budget, the cost rules, and the job-costing spine.
2. `docs/session-handoff.md` § STANDING CONSTRAINTS: rules that the code does not show
   (no AWS, never push or deploy unless asked, no employer names or personal email in the repo,
   commit with the GitHub no-reply address). Its Indiana references are historical; the business is
   in Minnesota.
3. `notes/goals.md`: where each goal stands.
4. The ticket you are picking up, in `docs/tickets/`.

## Where we left off (2026-12-28)

**New direction, 2026-12-29:** the stakeholder wants sales in the platform (leads and CRM, quotes, a public
quote form, referrals, advertising results), for one company. Order and reasons: `docs/roadmap.md` § Slice 7.
**Live on `main` since 2026-12-30:** leads (TURF-089), automatic follow-up, invoices and settings (TURF-090, TURF-091),
QuickBooks Desktop (TURF-092). Migrations through 0020 are applied. QuickBooks has never met a real copy; that needs
the private copy. The public demo refuses to connect one.

**Waiting for review on local branch `feat/quotes`:** TURF-093, quotes and sales results. Migration 0021 must reach
production BEFORE the code (the order is under "Migrations 0015, 0016 and 0017" below).

Real email needs `RESEND_API_KEY` on a PRIVATE deployment, never the demo. **The private copy is on hold** until the
owner has the stakeholder's details. Still to ask him: which QuickBooks year, and whether it already sends reminders.
Next: referrals, then advertising.

Between midnight and about 10:30am Central, four crew browser tests fail: the seeded stop's arrival is still ahead of the
clock. Seed and run with `BUSINESS_TIME_ZONE=Asia/Tokyo`, then seed again without it.

**Approved and pushed to `main` 2026-12-29. The owner will collect end-user feedback on the Properties page and polish it later:**

- **TURF-087:** the nightly reset now puts back every column of a seeded row. It used to keep a visitor's
  stop order and a few other edits forever.
- **TURF-086 and TURF-088:** the Properties list has a search, three views (Serviced, On hold, No longer
  serviced), town headings and the next visit. The held property is now in the default view.

Next: Customers, Equipment, Crews and Job costing in the same style, then TURF-038. Everything below is
also on `main` and deployed.

- **TURF-083 and TURF-084:** the redesign. Board, navigation, property page, crew screen and landing page.
  The owner liked the board ("much better") and asked for the rest with the emphasis on intuitive; the
  last three were approved and pushed to `main` on 2026-12-28. The other office pages have the new colours but their old layouts.
- **TURF-082 is live** (pushed to `main` 2026-12-26 as `6ba11b2`; a GET without the secret now answers 404,
  not 405). Confirmed 2026-12-28: the live board has stops dated that day.
- **TURF-085:** tapping a stop on the crew's route opens it, with or without signal. A crew cannot
  start a stop while another is running (owner confirmed 2026-12-28). 
- Checked 2026-12-26: 2030 unit, 141 integration, e2e 212 passed and 1 failed (the known S3 one). If an e2e
  run stalls or times out in odd places, check `pmset -g log`: the laptop sleeps with its lid closed.

## Before that (2026-12-22)

**TURF-069, crew membership, is shipped.** All six steps of the ticket's build order are on `main`: the office
roster and day lookup at `/crews`, the optional "Who was here?" box on the crew's stop screen, and a line on
the visit when the recorded headcount and the crew list disagree. **Next feature: TURF-038**, which
builds on this ticket.

- **The scheduled demo reset did not run (fixed on the branch above).** Vercel Cron sends GET;
  `src/app/api/cron/reset-demo/route.ts` exports only POST, so production answers 405 (confirmed 2026-12-22).
  Runs made by hand with POST do work, which hid it. On 2026-12-22 the newest live visits were dated Dec 21,
  so the board and the crew's `/today` were empty, and anything visitors type stays until a manual run.
- Still to check on the live demo once the crew has stops: the "Who was here?" box. It is tested locally only.

- Migrations 0015, 0016 and 0017 went to production BEFORE the code did. The migrate endpoint only knows the
  files in its own build, so the order was: `npx vercel deploy --prod --skip-domain` (a production build that
  the live address does not point at), call `/api/admin/migrate` on that build with `npx vercel curl`, then
  push `main`. Use the same order for any migration the new code reads straight away.
- `vercel curl` added a Protection Bypass for Automation secret to the Vercel project. It stays until revoked
  under Deployment Protection.

## Current state

| | |
|---|---|
| Repo | https://github.com/smithandrew5445/turfops, **public** since 2026-12-22. `main` is the only branch |
| `main` | Pushed and deployed. Production runs the tip of `main` |
| Live demo | https://turfops-mu.vercel.app. **Not** `turfops.vercel.app`, which is someone else's app |
| Deploys | A push to `main` auto-deploys to Production through Vercel's GitHub integration |
| Tests (2026-12-22, local) | 2006 unit (89 files) · 141 integration + 1 skipped · e2e 208 passed, 1 failed (the S3 one, below) |
| Accessibility | axe scans 15 public, office and crew pages in e2e (`e2e/accessibility.spec.ts`, `e2e/a11y-public-pages.spec.ts`) and fails on any WCAG A/AA violation |
| Migrations | 18 (0000–0017), all applied in production |
| Seed data | Fully fictional, including seed keys and photo storage paths. `src/db/seed/fictional.test.ts` enforces it |
| License | All rights reserved (`LICENSE`). `package.json` says `UNLICENSED` |
| Support email | `support@andrewsmithdev.com`, an ImprovMX alias on the owner's domain. Reroute it in ImprovMX, not in code |
| Tickets | 91 files, TURF-001 → TURF-091 |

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

1. **The rest of snow:** TURF-038 (who was driving), 017 (billable equipment hours), 016 (materials
   purchase reconciliation).
2. **Small fixes:** TURF-026 (a rejected write cannot be cleared), 070 (quantity with no product is
   invisible to the no-salt report), 073 (oversized upload has no error body on Vercel), 057.
3. **Before phase 2:** TURF-043 (scheduled backups need the VPS), TURF-035 (licence and insurance
   expiry).
4. **Later:** TURF-029/030 (equipment per visit, hour meters), 025, 040, 015, and the partial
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
