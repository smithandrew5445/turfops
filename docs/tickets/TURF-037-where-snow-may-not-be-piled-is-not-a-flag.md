# TURF-037: where snow may not be piled is not a flag, and it is the highest-liability snow note in the trade

Slice: 1 — Property record + visit tracking
Status: done — 2026-12-21
Size: S

Raised unprompted by `green-thumb` on 2026-08-22 while ruling on TURF-028. It is not part of that
ticket: TURF-028 is about what the app does with flags it already has, this is a flag the set is
missing.

## Why

The flag set (`domain-rules.md` § 6) carries access code, animal warning and no-salt. It does not
carry **where snow may not be piled**, and in this trade that note causes more disputes and more
real damage than a missed access code does.

Where a plow operator must not push snow:

- onto a **septic field** — compaction and freezing damage, expensive and not visible until spring
- **over a hydrant** — a code problem and a fire-department problem, not just a customer one
- **against a garage door** — melt-freeze cycles and door damage
- **blocking a neighbour's sightline** at the end of a shared drive — this is how a collision
  becomes our collision
- **on turf that will be dead in April** — a spring callback and a replant

And the decisive property: **unlike salt, the damage is done by the FIRST push, and it is
unfixable.** There is no partial compliance and no remediation on site. A pile against a garage
door cannot be un-piled once it is 4 feet deep and freezing.

Closely related site facts in the same family, which the same note or field should carry:

- **driveway markers and stakes** — where they are, so they are not sheared off
- **irrigation heads near the plow line** — the same failure, in April, at our cost

`green-thumb` ranks this **above `requires_access_code`** in urgency. A missed gate code costs 20
minutes and fuel; a pile on a septic field is a repair bill and an argument.

## Acceptance criteria

- [x] A property can record where snow may not be piled, as a flagged standing crew note in the
      same family as `animal_warning` — free text for the *where*, because the list above is not
      closeable and a picker would lose "not against the neighbour's fence on the west side"
- [x] The flag surfaces with the other high-stakes flags on the field job screen, and on the route
      list per TURF-028 item (c) — it is a **planning** fact: the driver decides where the pile
      goes on approach, not after arriving
- [x] Scoped to snow service so it is not noise on a July mow (TURF-028 item (b), § 6.5)
- [x] Present on the office property create/edit screens, editable there
- [x] Seeded on at least one snow property in the demo dataset, so the flag has a visible reader
- [x] Driveway markers / stakes and irrigation heads near the plow line are expressible — a second
      flag or the same note is `bedrock`'s and `green-thumb`'s call, not decided here

## Notes

**This flag does not gate Start**, and does not get a required acknowledgement. It fails the
four-part threshold test in `domain-rules.md` § 6.2 for the same reasons `no_salt` does — the
damage happens mid-visit at the moment of the push, and on a snow night the driver may be a
subcontractor whose actions the app cannot attribute to a named person (TURF-038). See **ADR-0016**.
Its value is entirely in being **read early**, which is why the route-list placement matters more
than the panel does.

Recorded in `domain-rules.md` § 6.6.

## Resolution — 2026-12-21

**One nullable text column, `properties.snow_pile_restrictions`, and no boolean** (migration 0014).
The presence of text IS the flag. `animal_warning` is a boolean with a generic body because the note
it points at lives in the free text; here the "where" is the entire content, and a boolean beside it
could only agree with it or contradict it. `properties_snow_pile_restrictions_not_blank` refuses
whitespace-only text, so a raised flag always has something to read.

**Driveway markers and irrigation heads go in the same note**, not a second flag. They are the same
push and the same failure (found in April, at our cost), and the form's hint names them, so they are
expressible without a fifth amber line on the screen. This was the call the ticket left to `bedrock`
and `green-thumb`. It was made here without a separate review, so revisit it if they disagree.

What shipped:

- Crew stop detail and route-list row, **snow only**, through the existing `FLAG_SERVICE_SCOPE`
  matrix. Glyph: `MountainSnow`, the same on both screens. Spoken label "Where not to pile snow" on
  the panel and "snow pile restriction" on the row
- Office property record, **unscoped**, matching the no-salt asymmetry
- Office create/edit form: a three-row textarea. Blank saves as null
- One wording function, `noPileNoteBody`, shared by both queries: "Don’t pile snow: …", verb first
- Seeded on `petrosky-fallbrook` (septic field, garage door, reflector stakes)

Tests: unit (scope on the row and the detail, wording, whitespace, schema normalisation and cap),
integration (`schema.test.ts`: verbatim storage, null, whitespace refused), and e2e
(`snow-pile.spec.ts`: seeded flag on the record; form → column → record; clearing clears).

**A real defect caught on the first integration run:** the constraint was first written as
`btrim(x) <> ''`, and one-argument `btrim` strips spaces only, so `"\n\t"` passed. It is now a
`[^[:space:]]` regex. The e2e form test was confirmed red with the field's `name` broken.

**Not covered end to end on the crew screen:** today's seeded route has no snow stop (the seed's
winter visits are historical), so the crew-side placement is proven by the unit suite only.
