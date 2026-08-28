import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createScratchDatabase, dropScratchDatabase, inRolledBackTransaction, type Sql } from './harness'

// THE PER-VISIT ROUTE SEQUENCE, AGAINST A REAL POSTGRES (TURF-068).
//
// WHAT ONLY A DATABASE CAN PROVE. The whole feature is one clause —
// `display_sequence asc nulls last` — layered between the division and the standing property order
// (src/db/queries/todays-route.ts). Three properties of that clause are invisible to a unit test:
//
//   1. **`nulls last` actually placing nulls last.** Postgres defaults ASC to NULLS LAST, so the
//      clause looks redundant and is not: an unsequenced stop must fall BELOW every placed one, and
//      getting it backwards would let five freshly-created visits push a deliberately-placed stop
//      from position 3 to position 8. That is the exact shuffle the column exists to prevent.
//   2. **The layering.** `display_sequence` sits ABOVE `route_sort_order`, so today's dispatch
//      decision beats the standing route. Swap the two and a reorder silently does nothing whenever
//      the standing orders differ — which is always.
//   3. **The column being nullable with no default.** Every visit that existed before migration 0010
//      and every visit created since must still sort by the standing order. Nothing was backfilled;
//      this asserts nothing needed to be.
//
// Raw SQL and the SAME ORDER BY the query module uses, deliberately duplicated rather than imported:
// `todays-route.ts` is `server-only` and carries the hot-reload pool singleton. The duplication is the
// point of failure this test is FOR — if the two drift, the e2e (`route-order.spec.ts`) still catches
// it end to end, so the pair covers both the SQL semantics and the wiring.

let sql: Sql

beforeAll(async () => {
  const created = await createScratchDatabase()
  sql = created.sql
})

afterAll(async () => {
  if (sql !== undefined) await dropScratchDatabase(sql)
})

const DATE = '2026-08-28'

/**
 * A division, a customer, and N properties with ASCENDING standing route order, plus one scheduled
 * visit each. Returns the addresses paired with their visit ids.
 *
 * Standing order 10, 20, 30… so the baseline order is unambiguous and any reorder is visible as a
 * departure from it rather than as a tie broken by address.
 */
async function setupDay(tx: Sql, count: number) {
  const [division] = await tx<{ id: string }[]>`
    insert into divisions (name) values ('Lawncare') returning id`
  const [customer] = await tx<{ id: string }[]>`
    insert into customers (name) values ('Route Order Test') returning id`

  const stops: { addr: string; visitId: string }[] = []
  for (let index = 0; index < count; index += 1) {
    const addr = `${100 + index} Test St`
    const [property] = await tx<{ id: string }[]>`
      insert into properties (customer_id, address_line1, city, state, postal_code, route_sort_order)
      values (${customer!.id}, ${addr}, 'Carmel', 'IN', '46032', ${(index + 1) * 10})
      returning id`
    const [visit] = await tx<{ id: string }[]>`
      insert into visits (property_id, division_id, service_type, scheduled_date, status)
      values (${property!.id}, ${division!.id}, 'mowing', ${DATE}, 'scheduled')
      returning id`
    stops.push({ addr, visitId: visit!.id })
  }
  return stops
}

/** The day in the order the app renders it — the same ORDER BY as `getRouteForDate`. */
async function renderedOrder(tx: Sql): Promise<readonly string[]> {
  const rows = await tx<{ addr: string }[]>`
    select p.address_line1 as addr
    from visits v
    join properties p on p.id = v.property_id
    join divisions d on d.id = v.division_id
    where v.scheduled_date = ${DATE} and v.deleted_at is null and v.status <> 'canceled'
    order by d.sort_order asc, v.display_sequence asc nulls last,
             p.route_sort_order asc, p.address_line1 asc, v.id asc`
  return rows.map((row) => row.addr)
}

describe('display_sequence orders the day', () => {
  it('falls back to the standing route order when every value is null', async () => {
    // THE NO-OP CASE, and it is the one that matters most: migration 0010 added a nullable column and
    // backfilled nothing, so this asserts the migration changed no existing behaviour.
    await inRolledBackTransaction(sql, async (tx) => {
      const stops = await setupDay(tx, 4)
      expect(await renderedOrder(tx)).toEqual(stops.map((stop) => stop.addr))
    })
  })

  it('reverses the day when the sequence is written in reverse', async () => {
    await inRolledBackTransaction(sql, async (tx) => {
      const stops = await setupDay(tx, 4)
      const reversed = [...stops].reverse()

      // Gap-based (10, 20, 30…), the way `reorderRoute` writes it — sparse on purpose so a stop can be
      // inserted between two others without renumbering.
      for (const [index, stop] of reversed.entries()) {
        await tx`update visits set display_sequence = ${(index + 1) * 10} where id = ${stop.visitId}`
      }

      expect(await renderedOrder(tx)).toEqual(reversed.map((stop) => stop.addr))
    })
  })

  it('beats route_sort_order rather than being beaten by it', async () => {
    // THE LAYERING, pinned directly. Sequencing ONLY the last stop to position 10 must bring it to the
    // front, even though its standing order is the highest in the day. If the two keys were swapped in
    // the ORDER BY this would come out unchanged — a reorder that silently does nothing.
    await inRolledBackTransaction(sql, async (tx) => {
      const stops = await setupDay(tx, 4)
      const last = stops[stops.length - 1]!

      await tx`update visits set display_sequence = 10 where id = ${last.visitId}`

      const order = await renderedOrder(tx)
      expect(order[0]).toBe(last.addr)
    })
  })

  it('places an unsequenced stop AFTER every sequenced one, even with a lower standing order', async () => {
    // `nulls last` EARNING ITS KEYWORDS. The first stop keeps null and the standing-lowest order; the
    // other three are sequenced. Null must still fall to the END — otherwise a new visit created after
    // the office sequenced the day would jump to the front of a route somebody had deliberately set.
    await inRolledBackTransaction(sql, async (tx) => {
      const stops = await setupDay(tx, 4)

      for (const [index, stop] of stops.slice(1).entries()) {
        await tx`update visits set display_sequence = ${(index + 1) * 10} where id = ${stop.visitId}`
      }

      const order = await renderedOrder(tx)
      expect(order[order.length - 1]).toBe(stops[0]!.addr)
    })
  })

  it('breaks a tie deterministically when two stops share a sequence', async () => {
    // NO UNIQUE CONSTRAINT, deliberately — `display_sequence` is a sort key, not a position. So ties
    // are legal and must not shuffle between page loads, which is what `visits.id` last in the ORDER BY
    // is for. A crew re-reading a shuffled route loses their place.
    await inRolledBackTransaction(sql, async (tx) => {
      const stops = await setupDay(tx, 3)
      for (const stop of stops) {
        await tx`update visits set display_sequence = 10 where id = ${stop.visitId}`
      }

      const first = await renderedOrder(tx)
      const second = await renderedOrder(tx)
      expect(first).toEqual(second)
      expect(first).toHaveLength(3)
    })
  })

  it('accepts a gap-based sequence without requiring dense positions', async () => {
    // The write pattern `reorderRoute` uses. Values 10/20/30 with nothing at 1..9 must be as valid as
    // 1/2/3 — there is no check constraint and no assumption of density anywhere.
    await inRolledBackTransaction(sql, async (tx) => {
      const stops = await setupDay(tx, 3)
      await tx`update visits set display_sequence = 30 where id = ${stops[0]!.visitId}`
      await tx`update visits set display_sequence = 10 where id = ${stops[1]!.visitId}`
      await tx`update visits set display_sequence = 20 where id = ${stops[2]!.visitId}`

      expect(await renderedOrder(tx)).toEqual([stops[1]!.addr, stops[2]!.addr, stops[0]!.addr])
    })
  })
})
