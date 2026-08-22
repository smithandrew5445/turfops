# Tickets

Lightweight, local ticket tracking for TurfOps. One markdown file per ticket, committed with the code.

## Workflow

1. **Create** — Write ticket in `docs/tickets/TURF-NNN-slug.md` following format in `docs/standards.md`
2. **Start** — Update status to `in-progress`, branch as `feat/TURF-NNN-slug`
3. **Build** — Reference ticket in commits with `Refs: TURF-NNN`
4. **Complete** — Mark `done`, final commit uses `Closes: TURF-NNN`
5. **Merge** — Squash-merge to main, delete branch

## Status values

- `todo` — ready to start
- `in-progress` — actively being worked
- `review` — code complete, needs review
- `done` — merged to main

## Current slice

**Slice 2 — Suspended status, equipment, and assignment.** Three of its four roadmap bullets are
done; "equipment list, easily edited" is not, and is tracked by **TURF-032** and **TURF-033**.

Slice 1 (TURF-001 through TURF-012) is sound but not closed out — `docs/roadmap.md` carries the
ledger of what shipped versus what moved, and TURF-023 is the audit record.

Later slices are sequenced in `docs/roadmap.md`.

Tickets numbered above TURF-012 are audit findings and gap records rather than planned slice work;
each names the slice it belongs to in its header.

## Not slice-scoped

Two tickets are neither slice work nor audit findings. `docs/roadmap.md` § "Accepted, not yet
scheduled" carries them and their sequencing.

- ~~**TURF-034**~~ — no test touches a real database. **Done 2026-08-22:** `npm run test:db`, 23
  tests against a scratch database, documented in README as a pre-merge step.
- **TURF-035** — business credentials and expiry alerts. The table can ship early; the alerting
  waits on Slice 5's notification delivery.

### Deployment (new 2026-08-22)

Nothing has ever been deployed. These three came out of one audit and are deliberately separate,
because the demo goes to Vercel and would otherwise let the other two ride along unverified.

- **TURF-041** — deploy the public demo. Vercel + Neon + R2, `turfops_demo`, nightly reset.
  Hard constraint: no account, credential, or billing relationship shared with the developer's
  employer — hence R2 rather than AWS S3.
- **TURF-042** — the Docker image has never been built or booted. Blocks phase 2, not the demo.
- **TURF-043** — no backup and no tested restore. `sentinel` holds a veto on phase 2 for this one.

A third, employee and crew-member profiles, is forthcoming — its PII half is under review.
