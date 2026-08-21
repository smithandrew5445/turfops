# TURF-006: Property details screen (office view)

Slice: 1 — Property record + visit tracking
Status: partial — screen and query seam ship, 28 tests; contact fields unselected, no edit path (TURF-023)
Size: L

## Why
The office needs one screen showing the property's standing details, crew notes, and every visit/quote/invoice in a unified timeline. This is the portfolio's centerpiece demo screen.

## Acceptance criteria
- [ ] Route at `/properties/[id]` showing property details per wireframes/property.html
- [ ] Header: address, customer link, property type, agreements badges
- [ ] Left column: property details (turf area, mow time, gate, slope, obstacles, drive time), crew notes (amber box), contact info
- [ ] Center column: unified activity feed showing all visits with status color-coding, photos, revenue, invoice links
- [ ] Activity feed includes skipped visits with reason shown
- [ ] "Add job" button routes to visit creation
- [ ] Loading, empty, error, populated states per `docs/standards.md`
- [ ] Desktop-first layout; data-dense allowed (this is not a crew screen)
- [ ] Auth: office role sees all fields; crew role forbidden (enforced in Server Action)

## Notes
Wireframe shows quotes/invoices in the activity feed — those are future slices, so show visits only for now. Feed should be designed to accept other entity types later without restructuring.
