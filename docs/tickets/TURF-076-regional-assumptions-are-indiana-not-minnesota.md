# TURF-076: Regional assumptions are central Indiana, not Minnesota

Slice: cross-cutting
Status: todo
Size: M

## Why
The operation is in Minnesota (owner, 2026-10-02), but the agronomy and the demo data were written
for central Indiana. Grub-control timing and the materials defaults steer what a crew records, and
a Minnesota season is shorter with a much heavier snow load. The timezone half is already fixed
(ADR-0010 amendment, 2026-10-02).

## Acceptance criteria
- [ ] `green-thumb` reviews every central-Indiana claim for Minnesota: the grub window in
      `src/components/field/materials.ts`, `materials-capture.tsx`, and the treatment rounds in
      `src/db/seed/data.ts`
- [ ] The materials presets and the treatment-gate reasoning are corrected where Minnesota differs
- [ ] Seeded customers and properties use Minnesota addresses that the US Census geocoder
      resolves (the demo should look like the real operation)
- [ ] The seed's mowing and snow calendar fits a Minnesota season
- [ ] `grep -rni "indiana" src` returns nothing except fixtures that test state-name validation

## Notes
The seed is clock-derived and keyed by deterministic UUIDv5. Changing addresses changes no keys,
but re-run `npm run db:seed` and the demo reset afterwards (TURF-064, TURF-065), and check that the
seeded photos still match their properties.
