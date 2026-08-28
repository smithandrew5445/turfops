# ADR-0009: Manual route sequencing via `sort_order`, not a routing API

Date: 2026-08-21
Status: Accepted

## Context

The daily route sheet is the most-run screen in the app — it serves both the crew field screen
and the office route board, which are the same rows at different fidelities. It needs the day's
stops in the order the crew will drive them.

The reflexive answer is a route-optimization API: send the day's addresses, get back an optimal
sequence. **Per-request routing APIs are the largest cost risk in this domain.** They are
metered per waypoint per request, and a route board that recomputes on every render or every
reorder multiplies fast — against a target of about $8/mo self-hosted.

They also buy less than they appear to at this scale. At roughly 150 properties across a
handful of crews, route order is not a hard optimization problem: it is stable week to week,
the crews already know the neighborhoods, and the ordering constraints an API cannot see are
the ones that actually matter — a commercial account that must be mowed before its lot fills
at 9am, a property whose homeowner works nights, a school that cannot be serviced during
recess, gate access hours, and the fact that the last stop should be near the shop.

An optimizer would produce a sequence the foreman then reorders by hand. Paying per request for
a first draft that gets overridden is the worst of both.

## Decision

**Route order is `properties.route_sort_order`, a manually maintained integer.** The office
drags stops into order; the sequence persists until someone changes it.

```
route_sort_order  integer  not null default 0
```

The route query orders by it, and the field screen presents a **1-based sequence** ("Stop 3 of
11") computed from the ordered rows — so the crew never does arithmetic on a sort key, and the
displayed position is independent of the stored integers.

A composite index serves the exact read:
`properties_route_order_idx (is_active, deleted_at, route_sort_order)`.

For **display**, MapLibre GL with OpenStreetMap tiles, not a per-request commercial maps SDK.
Showing pins needs no routing service.

Drive-time analysis (roadmap slice 6) comes from **recorded** arrival and departure timestamps
and odometer readings, not from a routing API's estimates. Measured drive time between real
stops with real trucks and real crews is better data than an API's model, and it is already
being captured for job costing.

## Consequences

- Routing cost is **$0** and does not scale with anything.
- Reordering is manual work for the office. Accepted: it is infrequent, and the person doing it
  holds the constraints no optimizer can see.
- `route_sort_order` is per **property**, not per day or per crew. So it is one global driving
  order, not a per-day sequence. That is sufficient today because routes are stable and
  neighborhood-clustered. It will not express "today crew 2 takes the north half in reverse".
  When that need is real, the fix is a sequence on the visit rather than an optimizer.

  **TAKEN UP 2026-08-28 (TURF-068), and this decision holds rather than being superseded.**
  `visits.display_sequence` (migration 0010) is that per-visit sequence: nullable, so null falls back
  to the standing order below, and layered ABOVE `route_sort_order` in the day's ORDER BY so today's
  dispatch decision beats the standing route. Written in gaps of ten, which is the gap-based ordering
  the next bullet already argued for — a reorder UI is what made reordering frequent.

  The standing order is still written by nothing but the seed, deliberately: editing it is a ~150-row
  bulk operation done rarely, and the trigger for a route-editor screen is standing-order edits
  becoming common, not this.
- `default 0` means new properties all land at position zero and need placing. A gap-based or
  fractional ordering would make drag-and-drop reordering cheaper (no renumbering of the rows
  in between). Worth revisiting if reordering becomes frequent; not worth pre-solving.
- If route optimization ever justifies itself, it slots in as a *suggestion* that writes
  `route_sort_order` once — a human-reviewed batch operation, not a read-path dependency. The
  column is already the right shape for that.

## Rejected

- **Google Routes / Mapbox Optimization / HERE** — metered per request, and the output gets
  hand-corrected anyway.
- **Self-hosted OSRM or Valhalla** — solves the cost problem and creates a bigger one: a
  multi-gigabyte routing service and its map extracts on an $8/mo VPS.
- **Computing order from coordinates in SQL** (nearest-neighbor over lat/lng) — ignores roads,
  ignores every real access constraint, and would need overriding as often as an API's answer.
- **A commercial maps SDK for display** — MapLibre + OSM tiles renders pins for free.
