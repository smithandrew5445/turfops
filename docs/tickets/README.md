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

- **TURF-034** — no test touches a real database. Cross-cutting test infrastructure; 48 check
  constraints and 18 column defaults are exercised by nothing, and three constraint-class defects
  reached `main` on 2026-08-21 as a result.
- **TURF-035** — business credentials and expiry alerts. The table can ship early; the alerting
  waits on Slice 5's notification delivery.

A third, employee and crew-member profiles, is forthcoming — its PII half is under review.
