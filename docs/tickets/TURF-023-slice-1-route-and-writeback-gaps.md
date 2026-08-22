# TURF-023: Slice 1's write paths and three routes are missing — the audit record

Slice: 1
Status: **done 2026-08-22** — every criterion met, including the status reconciliation this ticket
exists for. Kept rather than deleted: the failure it names is a planning failure that recurs, and it
recurred in the OPPOSITE direction within days of being filed — tickets reading `todo` while their
code had shipped. Same disagreement, same cost, different sign.
Size: L (split before working it)

## Why
`redline`'s third pass asked the useful question: **is the remaining work correctly captured by
tickets?** It was not. This ticket records the gaps found, so the roadmap stops overstating what
Slice 1 delivered.

When written, the app had **three** routes and every `TURF-001..012` ticket read `Status: todo`.

## Re-verified against c509de8 — 2026-08-21

Several items below are now closed by later commits, and two are not. Each line was checked
against the tree rather than against my memory of it; the method is stated so the next re-check is
cheap.

**Closed since this ticket was written**

| Item | Evidence |
|---|---|
| No sign-in page | `src/app/(public)/sign-in/page.tsx` exists on real Better Auth (TURF-021, now `done`) |
| Auth not wired | `src/instrumentation.ts` installs the Better Auth session provider; both demo logins work |
| `/today` Complete / Skip do not persist | They do, through the durable outbox in `src/offline/` (TURF-013, `in-progress` for the discard gap only) |
| `/` is the scaffold placeholder | Real landing page, and now reachable — `/` is public at `route-policy.ts:28` (TURF-024, `done`) |
| Route count is three | **Five** pages: `/`, `/sign-in`, `/today`, `/properties`, `/properties/[id]` |
| No office landing page | **Partly closed.** The public landing page at `/` exists (TURF-024), but `ROLE_HOME` still sends a signed-in office user to `/today`, a crew screen. The signed-in office home is still missing |

**Still open — verified, not assumed**

- **`createVisit` still has zero UI callers.** Defined at `src/actions/visits.ts:677`. Every other
  mention in the repo is a schema, a test, a comment at `src/offline/outbox-entry.ts:17`, or a
  string in the outbox's permission test list (`src/offline/outbox.test.ts:157`, which asserts the
  outbox *rejects* it for crew). Method: grepped `createVisit` across `src/` and `e2e/`; no `.tsx`,
  no route, no e2e caller. The property screen's "Add job" button still goes nowhere.
- **There is still no crew-note update action.** `src/actions/` contains only `sign-in.ts` and
  `visits.ts`. `visits.ts` exports `startVisit`, `completeVisit`, `skipVisit`, `cancelVisit`,
  `rescheduleVisit`, `createVisit` — and nothing that writes a property or a crew note. Method:
  listed every export in `src/actions/` and grepped for `updateCrewNote` / `updateProperty`, zero
  hits. `property:write` exists in `roles.ts` and is consumed nowhere, so the laminated-card notes
  can still be read and never changed.

Items below that this re-check did **not** independently verify (no `/customers` route, no property
create/edit route) are retained as written; they were true at authoring and nothing in c509de8
claimed to address them.

### Missing routes, each already in scope of a ticket that defers something else
- **TURF-008** (visit creation) defers *recurring agreements* only. Manual one-off creation is in
  scope and unbuilt. No route.
- **TURF-009** (customer list/detail) says "list filtering ships here". No `/customers` route, no
  `customers.ts` query, no action. Three `TODO(TURF-009)` admissions in the code.
- **TURF-010** (property create/edit) defers *geocoding* only. No route, no action — and the US
  Census geocoder adapter that was built has no caller as a result.

### Missing write-backs
- **TURF-002** requires office users to edit crew notes. No update action exists. So the
  laminated-card notes can be read and never changed. **Still open — see the re-check above.**
- ~~**TURF-007**'s Complete / Skip / note presets / scope checklist do not persist~~ — **closed.**
  They persist through the outbox (TURF-013). Note presets and the scope checklist persist only as
  text on `crew_note`, which is TURF-025's concern, not this one.

### Undocumented substitutions
- **TURF-007 specifies `/field/visits/[id]`; we shipped `/today`.** The substitution is
  defensible — a crew works a day, not a URL — but it is recorded nowhere, and the ticket now
  disagrees with the app.
- **No office landing page.** `ROLE_HOME` still sends an office user to `/today`, a crew screen,
  and attributes the gap to TURF-009, which never mentions an office home. The public landing page
  at `/` (TURF-024) is not this — it is the signed-out front door, not a signed-in office home.
  `/properties` is now the strongest candidate for `ROLE_HOME`.

## The failure this prevents
Not a runtime bug — a planning one, which is why it is worth a ticket rather than a comment. Every
Slice 1 ticket reading `todo` while the slice is described as landed means the next person cannot
tell what is done. That is the same "information in three places that disagree" problem this
product exists to solve, reproduced in our own tracker.

## Acceptance criteria
- [x] Split this into per-route tickets before implementing; do not work it as one item — done: the
      work landed as TURF-021 (sign-in), TURF-022 (photos), TURF-024 (`/`), TURF-032 and TURF-033
      (equipment), plus the customer and property routes below.
- [x] Each of TURF-001..012 has its status updated to reflect what actually shipped, with the
      deferred parts named — **done 2026-08-22, and this ticket is what it was measured against.**
      The statuses had drifted badly in the other direction by then: TURF-013, TURF-022, TURF-027,
      TURF-031, TURF-032, TURF-033 and TURF-036 all still read `todo` or `in-progress` while their
      code had shipped days earlier. Every claim was re-verified against the filesystem and the live
      database rather than from memory before being written down.
- [x] `docs/roadmap.md` states what Slice 1 delivered versus what moved — done, in the "Status as of"
      section, with counts anchored to a commit and re-measured rather than carried forward.
- [x] The `/today`-instead-of-`/field/visits/[id]` substitution is recorded — done, in TURF-007 and
      in the roadmap's "Recorded substitution" note. A crew works a day, not a URL.
- [x] `createVisit` gets a caller — done: `/properties/[id]/visits/new`, plus cancel and reschedule
      from the property record's activity thread.
- [x] An office landing page is built — `/board`, and `ROLE_HOME.office` now points at it. Before
      that the office user landed on `/today`, a CREW screen that strips money server-side by design,
      so the owner's own signature view was invisible on the first screen after signing in.

**The three routes this ticket was filed about all exist now**: `/customers` with detail and edit
(TURF-009), `/properties/new` and `/properties/[id]/edit` (TURF-010, which is what finally gave the
Census geocoder adapter a caller), and inline crew-note editing on the property record (TURF-002).

## Notes
Auth (ADR-0012, TURF-021), the offline queue (TURF-013), snow capture (TURF-014), and the photo
pipeline (TURF-022) are tracked separately and are not duplicated here.
