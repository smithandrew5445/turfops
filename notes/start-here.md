# Start here

Where to pick up, and what state the app is in. Keep this short: replace what is out of date rather than adding
below it. Detail belongs in the tickets, and rules and traps in `docs/session-handoff.md`.

**Last updated:** 2026-12-30

---

## Read first, in this order

1. `CLAUDE.md`: the stack, the portability budget, the cost rules, and the job-costing spine.
2. `docs/session-handoff.md` § Standing constraints: rules the code does not show (no AWS, never push or deploy
   unless asked, no employer names or personal email in the repo, commit with the GitHub no-reply address).
3. `docs/roadmap.md` § Slice 7: what is being built now, and in what order.
4. The ticket you are picking up, in `docs/tickets/`.

## Who this is for right now

One stakeholder, who runs a lawn and snow business alone with 8 full-time employees and is not technical. He wants
sales handled in the platform, automated as far as possible and self-explanatory. His leads come mostly from phone
calls and Facebook. One company: each business would get its own copy, and its name, website and email domain are
settings, never code.

## Where we left off

Everything built is live on `main`, with migrations through 0021 applied in production.

| Ticket | What it does |
|---|---|
| TURF-089 | Leads: who to call today, history, turning a lead into a customer |
| TURF-090 | Public quote request form, automatic replies and reminders he can reword, a morning email, settings |
| TURF-091 | Invoices: who owes what, with reminders until it is paid |
| TURF-092 | Unpaid invoices read from QuickBooks Desktop, US dollars only |
| TURF-093 | Quotes a customer accepts from a link, and a page on how sales are going |

**Two things have never met the real world**, and both need his private copy:

- **Email.** No message has gone through the real vendor. It needs `RESEND_API_KEY`, which must never be set on the
  public demo. `docker-compose.yml` does not pass that variable through yet.
- **QuickBooks.** Tested only against a simulated Web Connector. The demo refuses to connect one, on purpose.

## Pick up next, in order

1. **Referrals:** who sent whom, and a credit once the first job is done. No ticket yet.
2. **Advertising results:** cost per campaign, then per lead, per customer, and profit. No ticket yet.
3. **The stakeholder's private copy**, when his details arrive (below). It can jump the queue.
4. **Restyle Customers, Equipment, Crews and Job costing** to match the redesigned pages. They have the new colours
   but their old layouts. The Properties list also gets a polish once end-user feedback is in.
5. **The rest of snow:** TURF-038 (who was driving), 017 (billable equipment hours), 016 (materials reconciliation).
6. **Small fixes:** TURF-026, 057, 070, 073.

Before the private copy holds real records, TURF-043 (scheduled backups) has to be finished.

## Waiting on the owner

- **Ask the stakeholder:** which year of QuickBooks Desktop (pressing F2 inside it shows this; 2015 or later is
  needed), and whether QuickBooks already emails payment reminders. If it does, customers would be chased twice.
- **For the private copy:** his business details, website, email domain, and where it will be hosted.
- Turn on **push protection** for secret scanning (GitHub Settings, Advanced Security).
- Optional: the S3 values in the local `.env` for photos, and revoking the old R2 tokens (TURF-071).

## Current state

| | |
|---|---|
| Repo | https://github.com/smithandrew5445/turfops, public. `main` is what is deployed |
| Live demo | https://turfops-mu.vercel.app. **Not** `turfops.vercel.app`, which is someone else's app |
| Deploys | A push to `main` deploys to production |
| Demo reset | Every night at 09:00 UTC (3am Central in winter). New sample data appears only after it runs |
| Unit tests | 2143 passed, 101 files |
| Integration | 199 passed, 1 skipped |
| Browser | 230 passed, 190 skipped, 1 failed: `info.spec.ts` publish control, which needs S3 locally |
| Migrations | 22 (0000 to 0021), all applied in production |
| Seed data | Fictional, enforced by `src/db/seed/fictional.test.ts` |
| Tickets | TURF-001 to TURF-093 |

Old local branches (`feat/*`, `fix/*`, `ui/*`, `work/*`, `turf-069-*`) are finished work. **Never push
`backup/pre-rewrite`:** it is the history from before the 2026-12-21 rewrite, which removed private details.

## Releasing a change that has a migration

The database goes first, because the new code reads the new tables straight away. The migrate endpoint only knows the
files in its own build, so:

1. From a clean, committed branch: `npx vercel deploy --prod --skip-domain --yes`. The live address does not move.
2. POST to `/api/admin/migrate` on that deployment with `npx vercel curl`, sending `Authorization: Bearer` and the
   `CRON_SECRET`. Expect `"status":"migrated"` with the new migration named. Calling it twice is safe.
3. Fast-forward `main` and push. Watch the `verify` run for that commit (`gh run list --commit <sha>`); the newest
   run on `main` can be an unrelated Dependabot one.
4. Sign in to the live demo and open the pages that changed.

Never pass the secret through `sed` to hide it: it can contain `/`, and the error prints it. Use Python's
`str.replace` on captured output.

## Local machine

- **Mac:** Postgres.app on port **5432**, database `turfops`, user `andrew`, no password. The local
  `.env` points there, with generated local-only secrets. Cloned over HTTPS because this machine has
  no SSH key on GitHub. Repo-local git identity is set to the no-reply address.
- **Vercel CLI** is logged in and the folder is linked (`.vercel/`, gitignored).
- **S3 is unset locally**, so seeded photos and binder images 404 here. That is the one e2e failure
  (`info.spec.ts` › publish control, failing on console 404s). It is environmental, not a regression.
- Production's `CRON_SECRET` is Sensitive in Vercel and cannot be read back. To run the reset or the
  migrate endpoint by hand, the owner puts it in a file outside the repo.

## Before you debug anything

- **Seed first** (`npm run db:seed`). "Today" is fixed when the seed runs, so after midnight every crew test fails
  against an empty route.
- **Four crew browser tests fail early in the morning.** The seeded stop in progress has an arrival time that is
  still ahead of the clock (5:20am in the winter data, 10:22am in the mowing data), so it cannot be completed. Seed and
  run with `BUSINESS_TIME_ZONE=Asia/Tokyo`, then seed again without it. No ticket yet for a proper fix.
- **Quotes tests need a real build.** Against `npm run dev`, `quotes.spec.ts` fails on its check that no buttons are
  left after a yes. The likely cause is the dev toolbar's own button.
- **Dates in the seed drift.** Derive them from `TODAY`, and keep ids stable when dates move.
- If a browser run stalls in odd places, check `pmset -g log`: the laptop sleeps with its lid closed.

## Commands

```bash
npm install
npm run db:migrate && npm run db:seed   # always first
npm run verify                          # types, lint, unit tests
npm run test:db                         # integration, against a scratch Postgres
npx playwright test                     # builds and uses port 3000, so stop the dev server first
DEMO_OFFICE_EMAIL=demo.office@turfops.example DEMO_OFFICE_PASSWORD=demo-office-2026 npm run smoke:photos
```
