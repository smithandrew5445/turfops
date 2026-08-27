# TURF-004: Job-costing fields on visits

Slice: 1 — Property record + visit tracking
Status: **done** — closed by TURF-020 (2026-08-23). `crew_size` shipped and
`visits_labor_hours_reconcile` now enforces the definition, which is the one gap the old status
line named. Status corrected 2026-08-27 during a stale-status audit; the work landed four days
earlier and nobody updated the line.
Size: M

## Why
Revenue-per-hour, equipment right-sizing, and drive-time analysis are all the same feature: one record of who did what job, on what equipment, from when to when, for how much revenue. Build the capture now even though the analysis ships later.

## Acceptance criteria
- [ ] Add to `visits` table: assigned_crew (text), labor_hours (numeric), equipment_used (text), revenue (integer cents)
- [ ] Add arrival_time, departure_time (both `timestamptz`), each with source enum: `manual` | `geofence`
- [ ] Geofence is not built yet; manual entry is the only writer for now
- [ ] Cross-crew help recorded via `visit_crew_assists` join table (visit_id, assisting_crew, hours)
- [ ] Money stored as integer cents; all conversion through `src/lib/money.ts`
- [ ] Nullable revenue — not every visit is separately billed (e.g., seasonal snow contracts)
- [ ] Domain functions validate: labor_hours > 0 when complete, arrival < departure

## Notes
Cross-crew help is per-visit, not per-property: "crew 1 helped crew 2 at this address today" must be expressible. See CLAUDE.md § Job costing is the spine.
