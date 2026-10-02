# Start here

Where to pick up, and what state the app is in. Keep this short. It is a jumping-off point,
not a history: detail belongs in the tickets, and the long traps list lives in
`docs/session-handoff.md`.

**Last updated:** 2026-09-30

---

## Read first, in this order

1. `CLAUDE.md`: the stack, the portability budget, the cost rules, and the job-costing spine.
2. `docs/session-handoff.md` § STANDING CONSTRAINTS: rules that the code does not show
   (no AWS, never push or deploy unless asked, stay independent of the employer).
3. `notes/goals.md`: where each goal stands.
4. The ticket you are picking up, in `docs/tickets/`.

## Current state

| | |
|---|---|
| Last commit | `fb70abf` (2026-08-31): TURF-069 unblocked and re-scoped |
| Live demo | https://turfops-mu.vercel.app. **Not** `turfops.vercel.app`, which is someone else's app |
| Deployed code | `7876a7c`, verified live 2026-08-31 |
| Tests | 1873 unit (76 files), verified 2026-10-02 · 103 integration · 160 e2e as of 08-31 |
| Migrations | 12 applied (0000–0011) |
| ADRs | 16 |
| Tickets | 76 files, TURF-001 → TURF-076 |
| CI | `.github/workflows/verify.yml` exists |

### In flight

**TURF-074 (public pages, SEO, legal)** is merged to `main` (2026-10-02) but **not deployed**.
Governing law is Minnesota. Two follow-ups remain:
- **TURF-075**: replace the placeholder `support@example.com`. Left in place on purpose for now.
- Have someone qualified read the legal pages.

`*.ppk` and other SSH key names are gitignored; `git-sourcetree-ssh.ppk` sits in the repo root on
this machine and must never be committed.

**Timezone is Central** (2026-10-02). The business is in Minnesota. `BUSINESS_TIME_ZONE` defaults
to `America/Chicago`, and the board and crew header label the zone. Per-viewer zones were
considered and rejected; see the ADR-0010 amendment. If Vercel has `BUSINESS_TIME_ZONE` set
explicitly, it overrides the default; check before deploying. The agronomy and seed data are
still Indiana (TURF-076).

**This machine has no `.env`**, so `npm run test:db` and the signed-in e2e specs cannot run here.

## Pick up next, in order

1. **Deploy TURF-074** when asked. After the deploy, run the e2e suite
   against production with `--workers=1`.
2. **TURF-043: backups.** The scripts exist and one restore was verified. Scheduled backups and a
   restore against the business DB both need a VPS, which does not exist yet. This blocks phase 2.
3. **TURF-053 / 066 / 067: dead controls and copy that promises missing features.** Cheap fixes,
   and they are exactly what a hiring manager clicks.
4. **Snow: TURF-014 / 016 / 017 (+ 037, 038).** The largest domain area left, and the season is
   close.
5. **TURF-069: crew membership.** Unblocked, and both halves were chosen. Read the ticket's
   rulings and traps before starting.
6. Smaller open items: TURF-061, 063, 070, 071 (revoke old R2 tokens), 072, 073.

## Before you debug anything

- **Re-seed first** (`npm run db:seed`). The seed derives "today" when it runs, so after the date
  rolls over, every crew e2e spec fails against an empty route.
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
- Provision a VPS when phase 2 becomes real. It unblocks TURF-043.
- Choose the support email (TURF-075) and get the legal pages reviewed.
