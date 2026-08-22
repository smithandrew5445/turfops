# TURF-010: Property creation and editing

Slice: 1 — Property record + visit tracking
Status: **done** — `/properties/new` and `/properties/[id]/edit`, which is what finally gave the US Census geocoder adapter a caller. Coordinates are geocoded ONCE at creation and cached forever (CLAUDE.md § Cost rules); a property does not move.
Size: M

## Why
New customers need properties added; existing properties need details updated as conditions change (new gate code, different mow time estimate).

## Acceptance criteria
- [ ] "Add property" button on customer detail screen routes to property creation form
- [ ] Form: address, type (residential/commercial), turf_area, mow_time_estimate, gate_details, obstacles, slope_notes, crew_notes
- [ ] Customer auto-selected from context (adding from customer detail screen)
- [ ] Address validation: US format, required fields
- [ ] Geocoding deferred to later ticket; lat/lng nullable for now
- [ ] Property edit form (same fields, pre-populated)
- [ ] Crew notes editor with multi-line textarea, saves newlines
- [ ] On success, redirect to property detail (TURF-006)
- [ ] Server Action authorization (office role only)
- [ ] Zod validation at boundary

## Notes
Manual address entry for now. Geocoding (once, at creation) per CLAUDE.md cost rules is a future ticket. Property detail values (turf area, obstacles) inform job estimates but are not auto-populated from anything in Slice 1.
