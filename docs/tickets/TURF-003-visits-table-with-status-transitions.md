# TURF-003: Visits table with status transitions

Slice: 1 — Property record + visit tracking
Status: done — table, transitions, visit_status_events with UNIQUE(visit_id, idempotency_key)
Size: L

## Why
Rain days, no-shows, and rescheduling are routine. A system without a first-class `skipped` status gets lied to because crews have no honest way to record "we didn't do this work."

## Acceptance criteria
- [ ] `visits` table with property_id FK, scheduled_date, status, division_id FK
- [ ] Status enum: `scheduled`, `in_progress`, `complete`, `skipped`, `canceled`
- [ ] Legal transitions defined and enforced: scheduled → {in_progress, skipped, canceled}; in_progress → {complete, canceled}
- [ ] Illegal transitions (e.g., complete → scheduled) rejected with typed AppError
- [ ] `skipped` requires a reason (text column); skipped visits are never billable
- [ ] Nullable `agreement_id` FK for future recurrence (not built yet)
- [ ] Nullable `invoice_id` FK for future billing (not built yet)
- [ ] All state transitions logged with timestamp and actor
- [ ] Domain logic in `domain/visits/` tests status transitions including illegal ones

## Notes
Status transition tests are required coverage per `docs/standards.md`. This is the data spine for job costing — later tickets add crew, labor, revenue fields to this same table.
