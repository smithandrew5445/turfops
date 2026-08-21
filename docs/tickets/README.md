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

**Slice 1 — Property record + visit tracking** (TURF-001 through TURF-012)

The portfolio centerpiece. Delivers customers, properties, visits with full job-costing capture, and both the office property screen and the field crew screen.

Later slices are sequenced in `docs/roadmap.md`.
