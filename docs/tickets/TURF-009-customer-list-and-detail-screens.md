# TURF-009: Customer list and detail screens

Slice: 1 — Property record + visit tracking
Status: **done** — `/customers`, `/customers/new`, `/customers/[id]` and `/customers/[id]/edit`, with the query and actions behind them. An account opens from a NAME ALONE: everything else is nullable, because refusing to create a customer until an email exists is how a phone call at 7am becomes a sticky note.
Size: M

## Why
Properties belong to customers. The office needs a way to browse customers and see all their properties in one place.

## Acceptance criteria
- [ ] Route at `/customers` listing all customers with name, contact, property count, status badge
- [ ] Status badges: active (green), suspended (red)
- [ ] Filterable by status (active, suspended, all)
- [ ] Searchable by name
- [ ] "Add customer" button routes to creation form
- [ ] Customer detail at `/customers/[id]` showing contact info, status, and list of properties with links
- [ ] Each property row shows address and active agreement badges (if any)
- [ ] Customer creation form: name, phone, email, billing address, contact preferences
- [ ] Customer edit form (same fields)
- [ ] Auth: office role sees all; crew role forbidden

## Notes
Wireframe navigation bar shows "Customers" link routing here. This screen links to property detail (TURF-006). Suspended customers are Slice 2's field screen hard block; list filtering ships here.
