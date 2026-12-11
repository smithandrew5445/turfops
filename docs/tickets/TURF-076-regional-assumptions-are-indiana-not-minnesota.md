# TURF-076: Regional assumptions are central Indiana, not Minnesota

Slice: cross-cutting
Status: done — 2026-10-02
Size: M

## Why
The operation is in Minnesota (owner, 2026-10-02), but the agronomy and the demo data were written
for central Indiana. Grub-control timing and the materials defaults steer what a crew records, and
a Minnesota season is shorter with a much heavier snow load. The timezone half is already fixed
(ADR-0010 amendment, 2026-10-02).

## Acceptance criteria
- [x] `green-thumb` reviews every central-Indiana claim for Minnesota: the grub window in
      `src/components/field/materials.ts`, `materials-capture.tsx`, and the treatment rounds in
      `src/db/seed/data.ts`
- [x] The materials presets and the treatment-gate reasoning are corrected where Minnesota differs
- [x] Seeded customers and properties use Minnesota addresses that the US Census geocoder
      resolves (the demo should look like the real operation)
- [x] The seed's mowing and snow calendar fits a Minnesota season
- [x] `grep -rni "indiana" src` returns nothing except fixtures that test state-name validation

## Resolution (2026-10-02)

- **Addresses:** every seeded property and billing address is a real Maple Grove, Plymouth or Rogers
  street. Each geocodable one was checked against the US Census geocoder, and the coordinates are the
  ones it returned. The Rogers new build stays un-geocoded on purpose, as before.

  > **SUPERSEDED 2026-12-11 — the real addresses were a legal exposure.** The seed is public (demo and
  > repository) and pairs each property with invented occupants, gate codes and schedules, so real homes
  > and businesses were removed: fictional towns (Larkhaven, Fernhollow, Owlsbrook), invented streets,
  > 555-01xx phones, and coordinates moved as one rigid shape into verified open water in Lake Superior,
  > so drive times are unchanged. `src/db/seed/fictional.test.ts` holds the line; the comment above
  > `propertySpecs` in `src/db/seed/data.ts` says how to add a property safely. The Minnesota agronomy
  > and Central time are unaffected.
- **Keys are unchanged.** Seed keys like `hollen-ridgeway` feed the UUIDv5 ids AND the R2 photo object
  paths, so renaming them would orphan the live demo's photos. Only displayed fields changed.
- **Larkhaven Township** became **Larkhaven Township — Public Works**, a fictional body, rather than a
  real Minnesota city named as a customer.
- **Agronomy:** the seeded treatment round now follows the month TODAY falls in
  (`treatmentRoundFor`). Previously a fixed late-August grub application landed on whatever date the
  seed ran. The fall poa-annua pre-emergent, a transition-zone practice, is gone. Fertilizer lines say
  no-P, because of Minnesota's lawn phosphorus law.
- **Snow materials:** added "Treated salt (pre-wet)" and "Calcium / magnesium chloride". Rock salt
  fails around 15-20°F. Both melt, so both trip the no-salt warning.
- **Not changed:** unit-test fixtures that use an Indiana city purely to test formatting. They never
  touch the seed.

## Notes
The seed is clock-derived and keyed by deterministic UUIDv5. Changing addresses changes no keys,
but re-run `npm run db:seed` and the demo reset afterwards (TURF-064, TURF-065), and check that the
seeded photos still match their properties.
