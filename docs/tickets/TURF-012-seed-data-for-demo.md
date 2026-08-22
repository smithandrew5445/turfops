# TURF-012: Seed data for portfolio demo

Slice: 1 — Property record + visit tracking
Status: done — 3 divisions, 2 crews, 10 customers, 16 properties, **71 visits**, 185 status events, 14 photos, 16 equipment, 10 assignments, and Slice 3's 3 categories + 3 articles. Idempotent by deterministic UUIDv5, executed against real Postgres. **It does not delete**, which is right for a database that doubles as the owner's real one — and is why a separate destructive path exists (TURF-036).
Size: S

## Why
A hiring manager demoing this app needs realistic data that shows the system under real use: multiple customers, varied property types, visit history with skipped days, photos, cross-crew help. An empty system or obvious dummy data reads as unfinished.

## Acceptance criteria
- [ ] Seed script creates 8-12 customers (mix of residential and commercial, one suspended)
- [ ] 15-20 properties across those customers (commercial customers have multiple properties)
- [ ] Divisions seeded: Lawncare, Landscape, Snow
- [ ] 30-40 visits spanning 6 months with realistic status distribution: mostly complete, some skipped (rain), 1-2 canceled, a few scheduled upcoming
- [ ] Visit data includes: assigned crews, labor hours, equipment, revenue (varied), arrival/departure times
- [ ] 2-3 visits with cross-crew help recorded
- [ ] Standing crew notes on 50% of properties (gate codes, dog warnings, etc.)
- [ ] 10-15 photos attached to completed visits
- [ ] Placeholder images for photos (licensed or generated, not real customer data)
- [ ] Two user accounts seeded: one office role, one crew role (credentials documented in README)
- [ ] Seed script is idempotent (can run multiple times safely)
- [ ] Realistic names and addresses (use a generator, not "Test Customer 1")

## Notes
This is portfolio polish. Seed data demonstrates: customer/property separation, skipped visits (proving the system handles rain days honestly), cross-crew help (showing job-costing spine works), suspended customer (shows status enforcement ready for Slice 2's field block), and varied property types. Photo placeholders can be stock landscape images; just ensure licensing allows portfolio use.
