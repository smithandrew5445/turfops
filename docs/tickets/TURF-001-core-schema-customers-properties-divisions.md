# TURF-001: Core schema — customers, properties, divisions

Slice: 1 — Property record + visit tracking
Status: done — schema, migration 0000, indexes and check constraints landed; live-probed
Size: M

## Why
A commercial landscaping customer often has multiple properties. Separating customers from properties lets us bill one entity while tracking work at many addresses.

## Acceptance criteria
- [ ] `customers` table with name, contact info, status (active/suspended), created_at
- [ ] `properties` table with address, customer_id FK, type (residential/commercial), turf_area, gate_details, obstacles, slope_notes
- [ ] `divisions` table seeded with Lawncare, Landscape, Snow (user-editable later)
- [ ] Customer status includes `suspended` for non-payment blocking
- [ ] All timestamps are `timestamptz`
- [ ] Migration runs cleanly with no manual intervention
- [ ] Drizzle schema generates correct TypeScript types

## Notes
- Property addresses will be geocoded once at creation (ADR-0005, when that ships)
- `suspended` status is Slice 2's hard block on field screen; schema support ships here
- Nullable `agreement_id` FK added in TURF-003 when visits table exists
