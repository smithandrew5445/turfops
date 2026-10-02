# TURF-014: Snow visit capture — accumulation and materials

Slice: 1 — Property record + visit tracking
Status: done — 2026-10-02. Two criteria were superseded rather than built; see § Resolution.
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
- [x] ~~`CurrentVisit` carries `accumulationInches` and a materials entry~~ — the value lives in the
      visit DRAFT (`visit-draft.tsx`), like materials and crew size, because it is crew input travelling
      on the completion payload, not something the server renders back
- [x] Accumulation is enterable in one or two taps with presets covering the common tiers,
      not free-text (`field-scout`: never require typing where a preset will do)
- [x] *(TURF-028)* Material entry is preset-driven — salt, traction sand, none — with quantity as a preset
      step, not a keyboard
- [x] Note presets are division-aware: a snow visit must not offer "Extra trimming"
- [x] ~~A `no_salt` property HARD-BLOCKS salt selection~~ **SUPERSEDED by TURF-028 (d) and ADR-0016** — see § Resolution. — the standing note already surfaces on
      the screen; applying salt against it is a liability event (`domain-rules.md` §4)
- [x] *(already true of every completion)* Snow visits require arrival AND departure before completion — those timestamps are the
      liability record
- [x] The schema already supports all of the above; no migration should be needed. If one is,
      state why.
- [x] Tests (the no-salt one reworded, see § Resolution): the no-salt block; accumulation persists through the Server Action; a mowing
      visit never shows snow fields

## Resolution (2026-10-02)

Built: a 3-up preset grid on snow stops (`accumulation-capture.tsx`, values in `accumulation.ts`):
Under 1″ / ice (stored 0), 1, 2, 3, 4, 6, 8, 10, 12″ or more. Tiers from `green-thumb` for Twin Cities
contracts. Whole inches only. Not required, for the reason materials are not: a blocked Complete loses
the liability timestamps. Snow and treatment stops get their own note presets (`notePresetsFor`).

**The hard block was not built, deliberately.** TURF-028 (d) shipped after this ticket was written and
handles no-salt as a field reveal plus an office worklist, and ADR-0016 rejects a no-salt-only gate by
name: on sheet ice there may be no lawful action that honours the flag, and a block strands the
timestamps. `green-thumb` confirmed on 2026-10-02 that TURF-028 (d) wins.

**Arrival and departure were already required** on every completion: the payload always carries both
(`visit-action-bar.tsx`) and the schema requires them. `e2e/snow-capture.spec.ts` asserts both on a
snow completion, so the guarantee cannot quietly regress.

Tests: `accumulation.test.ts` (presets parse against the action's schema), `notePresetsFor` in
`visits.test.ts`, and `e2e/snow-capture.spec.ts` (tap reaches the column, both timestamps, no control
on a non-snow stop).

## Notes
Depends on nothing. `deriveScope` in `src/db/queries/visits.ts` already branches on
`serviceType` and has a snow branch phrased as "Apply material (if permitted)" — deliberately
a decision rather than a default. Extend from there.

Deferred by design (do NOT pull in): snow contract types, per-inch tiering, and trigger depth
live on an agreement, and agreements do not exist in Slice 1.
