# TURF-007: Field job screen (crew mobile view)

Slice: 1 — Property record + visit tracking
Status: todo
Size: L

## Why
Crews work in sunlight, with gloves, often offline. This screen is the field-facing half of the portfolio demo and the most UX-constrained screen in the app.

## Acceptance criteria
- [ ] Route at `/field/visits/[id]` per wireframes/field.html
- [ ] High contrast for sunlight (dark mode with bright accents)
- [ ] Touch targets ≥48px per `docs/standards.md` accessibility rules
- [ ] Current job card: address, division badge, estimated time, timer showing elapsed time, Navigate button
- [ ] Standing crew notes in amber box (same data as office view, emphasized more here)
- [ ] Quick-add note presets (buttons for common notes like "extra trimming", "turf issue")
- [ ] Photo upload button (calls TURF-005's upload logic)
- [ ] Complete and Skip buttons in thumb-reachable bottom bar
- [ ] Skip button prompts for reason before saving
- [ ] Offline banner when disconnected, showing queued update count
- [ ] Works offline: actions queue and sync when reconnected (optimistic UI updates)
- [ ] Auth: crew role only; no pricing/revenue shown (job-costing data captured but hidden)
- [ ] Loading skeleton matches final layout (not a spinner)

## Notes
No pricing shown in crew view per CLAUDE.md § Job costing is the spine — crews capture the data (times, equipment, hours), but profitability is office-only. Offline queueing is required; a dead tablet due to continuous GPS is a crew with no software.
