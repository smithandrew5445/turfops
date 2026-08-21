# TURF-014: Snow visit capture — accumulation and materials

Slice: 1 — Property record + visit tracking
Status: todo
Size: M

## Why
A plow driver at 4am cannot record the two things that decide what a snow push is worth:
inches of accumulation, and how much material went down. Both columns exist in the schema
(`visits.accumulation_inches`, `visits.materials_used`, `visits.materials_cost_micros`,
`visits.materials_billed_micros`) — nothing in the field UI writes to them.

`field-scout`'s verdict on the 4am case: the form factor and interaction model are right (dark
default, one tap, no typing, gloved-thumb targets), but the data model is incomplete. The
screen serves a mowing crew and cannot serve a snow crew.

## The failure this prevents
A per-inch contract bills by accumulation tier. A driver clears 14 properties overnight at
3.1 inches and logs none of it, because there is no field. The office bills those pushes from
memory or not at all. Separately, salt is billed by material used — untracked material is
unbilled revenue on every winter event.

And the liability case: a slip-and-fall claim at a property arrives three months later. The
defence is a timestamped record of when the crew was there and what they applied. Without
accumulation and materials, the record is incomplete exactly where it matters.

## Acceptance criteria
- [ ] `CurrentVisit` in `src/components/field/field-view-model.ts` carries
      `accumulationInches` and a materials entry — the type currently has neither
- [ ] Accumulation is enterable in one or two taps with presets covering the common tiers,
      not free-text (`field-scout`: never require typing where a preset will do)
- [ ] Material entry is preset-driven — salt, traction sand, none — with quantity as a preset
      step, not a keyboard
- [ ] Note presets are division-aware: a snow visit must not offer "Extra trimming"
- [ ] A `no_salt` property HARD-BLOCKS salt selection — the standing note already surfaces on
      the screen; applying salt against it is a liability event (`domain-rules.md` §4)
- [ ] Snow visits require arrival AND departure before completion — those timestamps are the
      liability record
- [ ] The schema already supports all of the above; no migration should be needed. If one is,
      state why.
- [ ] Tests: the no-salt block; accumulation persists through the Server Action; a mowing
      visit never shows snow fields

## Notes
Depends on nothing. `deriveScope` in `src/db/queries/visits.ts` already branches on
`serviceType` and has a snow branch phrased as "Apply material (if permitted)" — deliberately
a decision rather than a default. Extend from there.

Deferred by design (do NOT pull in): snow contract types, per-inch tiering, and trigger depth
live on an agreement, and agreements do not exist in Slice 1.
