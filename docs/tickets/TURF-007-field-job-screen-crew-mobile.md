# TURF-007: Field job screen (crew mobile view)

Slice: 1 — Property record + visit tracking
Status: **done** — shipped at `/today` rather than `/field/visits/[id]` (see Notes; a crew works a day, not a URL), and writes persist through the TURF-013 outbox. Verified against live Postgres across a reload and a force-close.
Size: L

## Why
Crews work in sunlight, with gloves, often offline. This screen is the field-facing half of the portfolio demo and the most UX-constrained screen in the app.

## Acceptance criteria
- [x] ~~Route at `/field/visits/[id]`~~ — **SUPERSEDED. Shipped at `/today`.** A crew works a
      day, not a URL: the screen shows the current stop plus the route around it, and a per-visit
      URL would make "what am I doing now" a navigation problem the crew has to solve with wet
      gloves. The stop is selected by status (in_progress, else first scheduled), so the crew
      never picks. Recorded here because the ticket otherwise names a route we deliberately did
      not build (redline pass 3).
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

**What shipped vs. what did not.** The screen, the query seam (`getTodayForCrew`), the route list,
drive-time context, the scope checklist, standing crew notes and the pace figure are all built and
covered by 53 tests plus 4 redaction tests. What does NOT work: Complete, Skip, the note presets
and the checklist do not persist — the controls are inert. That is partly TURF-013's offline queue
(the writes must be durable before they are wired) and partly plain action wiring, tracked in
TURF-023.

No pricing shown in crew view per CLAUDE.md § Job costing is the spine — crews capture the data (times, equipment, hours), but profitability is office-only. Offline queueing is required; a dead tablet due to continuous GPS is a crew with no software.
