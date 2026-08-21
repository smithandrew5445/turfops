# TURF-023: Slice 1's write paths and three routes are missing — the audit record

Slice: 1
Status: todo
Size: L (split before working it)

## Why
`redline`'s third pass asked the useful question: **is the remaining work correctly captured by
tickets?** It was not. This ticket records the gaps found, so the roadmap stops overstating what
Slice 1 delivered.

Verified: the app has exactly **three** routes — `/`, `/today`, `/properties/[id]`. Every
`TURF-001..012` ticket still reads `Status: todo`.

### Dead Server Action
`createVisit` exists in `src/actions/visits.ts` and has **zero callers**. The property screen's
"Add job" button goes nowhere. An action nobody calls is untested in the only way that matters.

### Missing routes, each already in scope of a ticket that defers something else
- **TURF-008** (visit creation) defers *recurring agreements* only. Manual one-off creation is in
  scope and unbuilt. No route.
- **TURF-009** (customer list/detail) says "list filtering ships here". No `/customers` route, no
  `customers.ts` query, no action. Three `TODO(TURF-009)` admissions in the code.
- **TURF-010** (property create/edit) defers *geocoding* only. No route, no action — and the US
  Census geocoder adapter that was built has no caller as a result.

### Missing write-backs
- **TURF-002** requires office users to edit crew notes. `properties/[id]/page.tsx:195` is a TODO;
  no update action exists. So the laminated-card notes can be read and never changed.
- **TURF-007**'s Complete / Skip / note presets / scope checklist do not persist
  (`visit-action-bar.tsx:27`). Partly TURF-013's offline queue, but the *action wiring* is separate
  and is not that ticket's job.

### Undocumented substitutions
- **TURF-007 specifies `/field/visits/[id]`; we shipped `/today`.** The substitution is
  defensible — a crew works a day, not a URL — but it is recorded nowhere, and the ticket now
  disagrees with the app.
- **No office landing page.** `route-policy.ts:19` sends an office user to `/today`, a crew screen,
  and attributes the gap to TURF-009, which never mentions an office home.

## The failure this prevents
Not a runtime bug — a planning one, which is why it is worth a ticket rather than a comment. Every
Slice 1 ticket reading `todo` while the slice is described as landed means the next person cannot
tell what is done. That is the same "information in three places that disagree" problem this
product exists to solve, reproduced in our own tracker.

## Acceptance criteria
- [ ] Split this into per-route tickets before implementing; do not work it as one item
- [ ] Each of TURF-001..012 has its status updated to reflect what actually shipped, with the
      deferred parts named
- [ ] `docs/roadmap.md` states what Slice 1 delivered versus what moved, so "Slice 1 is done"
      means something checkable
- [ ] The `/today`-instead-of-`/field/visits/[id]` substitution is recorded in TURF-007 or an ADR
- [ ] `createVisit` either gets a caller or is removed until it has one
- [ ] An office landing page is either built or explicitly deferred with `ROLE_HOME` commented to
      say why office lands on a crew screen

## Notes
Auth (ADR-0012, TURF-021), the offline queue (TURF-013), snow capture (TURF-014), and the photo
pipeline (TURF-022) are tracked separately and are not duplicated here.
