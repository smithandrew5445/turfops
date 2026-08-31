import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createScratchDatabase, dropScratchDatabase, inRolledBackTransaction, type Sql } from './harness'

// THE SHIPPED CONSTANT, IMPORTED — not a literal copy.
//
// It WAS a copy, and the copy made this file worthless against the drift it claims to cover: adding
// 'Ice melt' to the shipped list, or dropping "Customer's own product" from it, left every assertion
// here green. A test that restates the thing under test proves only that two literals match.
//
// Importable because `server-only` is enforced by the bundler for client boundaries, and this is a plain
// exported const in a module vitest loads in Node. The rest of the predicate is still hand-written below
// for the reason given there.
import { MELTING_PREFIXES } from '../src/db/queries/no-salt-exceptions'

// THE NO-SALT EXCEPTION QUERY'S SEMANTICS, AGAINST A REAL POSTGRES (TURF-028 (d)).
//
// WHAT ONLY A DATABASE CAN PROVE HERE. The report's whole substance is one WHERE clause: a prefix match
// over the product slot of `materials_used`, ANDed with a NOT over the combinations the property
// permits. Three things a unit test cannot reach:
//
//   1. THE PREFIX MATCH BEHAVING LIKE A PREFIX. `like 'Bulk salt%'` must match the product slot and
//      must NOT match the same words inside a quantity or a note. That is the entire defence against
//      the keyword-matching failure `materials.ts` refuses to commit in the field.
//   2. THE PERMITTED-PAIR EXCLUSION. A customer who accepts pet-safe de-icer has permitted something
//      that melts, and listing it would put a permanently unclearable row on a worklist — one of those
//      is enough to teach the office the screen is noise.
//   3. NULL VS PRESENT ON THE REASON, which is the difference between a row that is work and a row that
//      is a record. The office panel renders them differently and counts only one of them.
//
// Raw SQL and the SAME predicate the query module builds, duplicated deliberately: `no-salt-exceptions.ts`
// is `server-only` and carries the hot-reload pool singleton. The duplication is the failure mode this
// test is FOR — if the two drift, the e2e still catches it end to end, so the pair covers both the SQL
// semantics and the wiring.

let sql: Sql

beforeAll(async () => {
  const created = await createScratchDatabase()
  sql = created.sql
})

afterAll(async () => {
  if (sql !== undefined) await dropScratchDatabase(sql)
})


/** A no-salt property with the given alternative, plus one complete snow visit carrying `materials`. */
async function setupVisit(
  tx: Sql,
  alternative: string,
  materials: string | null,
  reason: string | null = null,
) {
  const [division] = await tx<{ id: string }[]>`
    insert into divisions (name) values ('Snow') returning id`
  const [customer] = await tx<{ id: string }[]>`
    insert into customers (name) values ('No Salt Test') returning id`
  const [property] = await tx<{ id: string }[]>`
    insert into properties (customer_id, address_line1, city, state, postal_code, is_no_salt, no_salt_alternative)
    values (${customer!.id}, '1 Test St', 'Carmel', 'IN', '46032', true, ${alternative})
    returning id`
  const [visit] = await tx<{ id: string }[]>`
    insert into visits (property_id, division_id, service_type, scheduled_date, status,
                        materials_used, no_salt_exception_reason)
    values (${property!.id}, ${division!.id}, 'snow', '2026-02-04', 'scheduled',
            ${materials}, ${reason})
    returning id`
  return { visitId: visit!.id }
}

/**
 * The report's row set, using the same predicate `exceptionRows` builds.
 *
 * THE MELTING LIST IS BUILT FROM THE IMPORT, not from four hardcoded slots. `sql([...])` interpolates
 * an array as a value list, so `like any(...)` covers however many prefixes the shipped constant holds —
 * add a fifth product there and this widens with it rather than silently ignoring it.
 */
async function exceptionRows(tx: Sql) {
  const melts = MELTING_PREFIXES.map((prefix) => `${prefix}%`)
  return tx<{ id: string; reason: string | null }[]>`
    select v.id, v.no_salt_exception_reason as reason
    from visits v
    join properties p on p.id = v.property_id
    where p.is_no_salt = true
      and v.materials_used is not null
      and v.deleted_at is null
      and p.deleted_at is null
      and v.status <> 'canceled'
      and v.materials_used like any(${melts})
      and not (v.materials_used like 'Pet-safe de-icer%' and p.no_salt_alternative = 'pet_safe_deicer_ok')
      and not (v.materials_used like ${"Customer's own product%"} and p.no_salt_alternative = 'customer_supplies_own')`
}

describe('the no-salt exception predicate', () => {
  it('finds a melting product on a property that permits none of them', async () => {
    await inRolledBackTransaction(sql, async (tx) => {
      await setupVisit(tx, 'none', 'Bulk salt · ~200 lb')
      expect(await exceptionRows(tx)).toHaveLength(1)
    })
  })

  it('does not find sand, grit, or nothing spread', async () => {
    // The compliant answer. It must be frictionless AND invisible to the report — a worklist that lists
    // the right behaviour is a worklist nobody reads.
    await inRolledBackTransaction(sql, async (tx) => {
      await setupVisit(tx, 'sand_or_grit_ok', 'Sand or grit · one bucket')
      expect(await exceptionRows(tx)).toHaveLength(0)
    })
    await inRolledBackTransaction(sql, async (tx) => {
      await setupVisit(tx, 'none', 'Nothing spread')
      expect(await exceptionRows(tx)).toHaveLength(0)
    })
  })

  it('excludes a melting product the property explicitly permits', async () => {
    await inRolledBackTransaction(sql, async (tx) => {
      await setupVisit(tx, 'pet_safe_deicer_ok', 'Pet-safe de-icer · ~15 lb')
      expect(await exceptionRows(tx)).toHaveLength(0)
    })
    await inRolledBackTransaction(sql, async (tx) => {
      await setupVisit(tx, 'customer_supplies_own', "Customer's own product · 1 jug")
      expect(await exceptionRows(tx)).toHaveLength(0)
    })
  })

  it('still flags a DIFFERENT melting product on a property that permits one', async () => {
    // The case a looser predicate would miss: bulk salt on a property that accepts pet-safe de-icer is
    // still the wrong product. "It permits something that melts" is not "it permits this".
    await inRolledBackTransaction(sql, async (tx) => {
      await setupVisit(tx, 'pet_safe_deicer_ok', 'Bulk salt · ~200 lb')
      expect(await exceptionRows(tx)).toHaveLength(1)
    })
    await inRolledBackTransaction(sql, async (tx) => {
      await setupVisit(tx, 'customer_supplies_own', 'Pet-safe de-icer · ~15 lb')
      expect(await exceptionRows(tx)).toHaveLength(1)
    })
  })

  it('matches the PRODUCT SLOT ONLY, not the word anywhere in the string', async () => {
    // THE ASSERTION THIS FILE EXISTS FOR. `materials.ts` refuses to answer the conflict question from
    // text because "no salt used, sanded only" contains the word "salt" and means the opposite. The
    // office side accepts a string match only because it is anchored to the front — where
    // `composeMaterials` always puts the product. If that anchoring is ever lost, this fails.
    await inRolledBackTransaction(sql, async (tx) => {
      await setupVisit(tx, 'none', 'Sand or grit · no salt used, sanded only')
      expect(await exceptionRows(tx)).toHaveLength(0)
    })
    await inRolledBackTransaction(sql, async (tx) => {
      await setupVisit(tx, 'none', 'Nothing spread · told her we do not use bulk salt here')
      expect(await exceptionRows(tx)).toHaveLength(0)
    })
  })

  it('ignores a property with no restriction', async () => {
    await inRolledBackTransaction(sql, async (tx) => {
      const [division] = await tx<{ id: string }[]>`
        insert into divisions (name) values ('Snow') returning id`
      const [customer] = await tx<{ id: string }[]>`
        insert into customers (name) values ('Ordinary') returning id`
      const [property] = await tx<{ id: string }[]>`
        insert into properties (customer_id, address_line1, city, state, postal_code)
        values (${customer!.id}, '2 Test St', 'Carmel', 'IN', '46032') returning id`
      await tx`insert into visits (property_id, division_id, service_type, scheduled_date, status, materials_used)
               values (${property!.id}, ${division!.id}, 'snow', '2026-02-04', 'scheduled', 'Bulk salt · ~400 lb')`

      expect(await exceptionRows(tx)).toHaveLength(0)
    })
  })

  it('excludes a canceled visit, which spread nothing', async () => {
    // A canceled row would otherwise sit unclearable on the worklist forever — and it describes work
    // that never happened.
    await inRolledBackTransaction(sql, async (tx) => {
      const { visitId } = await setupVisit(tx, 'none', 'Bulk salt · ~200 lb')
      // `visits_canceled_requires_reason` demands the timestamp alongside the reason — the same
      // pairing the cancel action writes.
      await tx`update visits set status = 'canceled', cancel_reason = 'duplicate',
                                 canceled_at = now() where id = ${visitId}`
      expect(await exceptionRows(tx)).toHaveLength(0)
    })
  })

  it('carries the reason through when one was recorded, and null when not', async () => {
    // The distinction the panel renders differently and counts only one side of: a row with a reason is
    // a record to read before the customer calls; a row without one is a phone call to make today.
    await inRolledBackTransaction(sql, async (tx) => {
      await setupVisit(tx, 'none', 'Bulk salt · ~200 lb', 'Sheet ice on the front walk')
      const [row] = await exceptionRows(tx)
      expect(row?.reason).toBe('Sheet ice on the front walk')
    })
    await inRolledBackTransaction(sql, async (tx) => {
      await setupVisit(tx, 'none', 'Bulk salt · ~200 lb')
      const [row] = await exceptionRows(tx)
      expect(row?.reason).toBeNull()
    })
  })

  it('accepts a reason with no length constraint fighting the schema', async () => {
    // The column is plain `text` with no CHECK — bounded at 300 in the input and the Zod schema
    // instead. Asserted so a future migration adding a constraint has to notice this decision.
    await inRolledBackTransaction(sql, async (tx) => {
      await setupVisit(tx, 'none', 'Bulk salt · ~200 lb', 'x'.repeat(1_000))
      const [row] = await exceptionRows(tx)
      expect(row?.reason).toHaveLength(1_000)
    })
  })
})
