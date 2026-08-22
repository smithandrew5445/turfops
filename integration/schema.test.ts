import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  assertScratchTargetForTest,
  createScratchDatabase,
  dropScratchDatabase,
  expectRejectedBy,
  inRolledBackTransaction,
  SCRATCH_DATABASE_NAME,
  type Sql,
} from './harness'

// THE SCHEMA, AGAINST REAL POSTGRES (TURF-034).
//
// Everything here asserts something a mock is structurally incapable of seeing: a check constraint, a
// unique index, or a column default. The unit suite answers "does my code do what I told it to"; this
// answers "will Postgres accept this", and three defects shipped because only the first was ever asked.
//
// EVERY TEST RUNS IN A TRANSACTION THAT ROLLS BACK, so nothing survives and no test can depend on
// another's rows — or pass because a previous run left something behind.
//
// EVERY REJECTION NAMES ITS CONSTRAINT. A bare `.rejects.toThrow()` passes when a different constraint
// fires, which would report a guarantee that does not exist.

let sql: Sql
let migrationCount = 0

beforeAll(async () => {
  const created = await createScratchDatabase()
  sql = created.sql
  migrationCount = created.migrationCount
})

afterAll(async () => {
  if (sql !== undefined) await dropScratchDatabase(sql)
})

// ---------------------------------------------------------------------------
// The guard, and the replay
// ---------------------------------------------------------------------------

describe('the harness refuses to touch anything real', () => {
  it('accepts only its own scratch database', () => {
    expect(() => assertScratchTargetForTest(SCRATCH_DATABASE_NAME)).not.toThrow()
  })

  it('refuses the live and demo databases by name', () => {
    // The failure mode of getting this wrong is dropping the owner's data, so it is asserted directly
    // rather than trusted to the fact that the suite currently passes.
    expect(() => assertScratchTargetForTest('turfops')).toThrow(/only run against/i)
    expect(() => assertScratchTargetForTest('turfops_demo')).toThrow(/only run against/i)
  })

  it('has a scratch name the destructive allow-list would also accept', () => {
    // `allowed-database.ts` treats a `_scratch` suffix as disposable. Keeping the two agreed means the
    // destructive guard and this harness cannot disagree about what is throwaway.
    expect(SCRATCH_DATABASE_NAME).toMatch(/_scratch$/)
  })
})

describe('migration replay', () => {
  // THIS IS A TEST IN ITS OWN RIGHT, not setup. `drizzle-kit check` catches drift between the schema
  // files and the snapshots; it does NOT catch a migration that cannot execute. Replaying from empty on
  // every run proves the migrations build the schema they claim to — which was previously only ever
  // verified by hand.
  it('replays every migration from empty', () => {
    expect(migrationCount).toBeGreaterThanOrEqual(7)
  })

  it('produces the tables the app expects', async () => {
    const rows = await sql<{ table_name: string }[]>`
      select table_name from information_schema.tables where table_schema = 'public'
    `
    const names = rows.map((row) => row.table_name)

    for (const expected of [
      'customers',
      'properties',
      'visits',
      'visit_status_events',
      'visit_crew_assists',
      'photos',
      'equipment',
      'crew_equipment_assignments',
      'crews',
      'divisions',
      'info_categories',
      'info_articles',
      'info_article_images',
    ]) {
      expect(names, expected).toContain(expected)
    }
  })

  it('carries a substantial number of check constraints, so the count cannot silently collapse', async () => {
    // A floor rather than an exact number: an exact count goes stale on every migration and gets
    // "fixed" by updating the literal, which is not a check. A collapse to near zero would mean a
    // migration dropped constraints, and that is what this catches.
    const [row] = await sql<{ n: number }[]>`
      select count(*)::int as n from pg_constraint
      where contype = 'c' and connamespace = 'public'::regnamespace
    `
    expect(row?.n ?? 0).toBeGreaterThanOrEqual(60)
  })
})

// ---------------------------------------------------------------------------
// Regressions for the three defects that shipped
// ---------------------------------------------------------------------------

describe('DEFECT 1: a visit needs its crew id and label together', () => {
  // `createVisit` wrote `assigned_crew` without `crew_id`. Every visit creation would have failed in
  // production while 910 mocked tests were green, because a mock cannot see a check constraint.
  async function seedParents(tx: Sql): Promise<{ propertyId: string; divisionId: string; crewId: string; crewName: string }> {
    const [division] = await tx<{ id: string }[]>`
      insert into divisions (name) values ('Lawncare') returning id
    `
    // `color_tone` is NOT NULL with no default and is constrained to a known set
    // (`crews_color_tone_known`) — the crew's colour on the board is a real domain value, not a
    // presentation afterthought, so there is nothing sensible to default it to.
    const [crew] = await tx<{ id: string; name: string }[]>`
      insert into crews (name, color_tone) values ('Crew A', 'complete') returning id, name
    `
    const [customer] = await tx<{ id: string }[]>`
      insert into customers (name) values ('Test Customer') returning id
    `
    const [property] = await tx<{ id: string }[]>`
      insert into properties (customer_id, address_line1, city, state, postal_code)
      values (${customer!.id}, '1 Test Way', 'Carmel', 'IN', '46033') returning id
    `
    return {
      propertyId: property!.id,
      divisionId: division!.id,
      crewId: crew!.id,
      crewName: crew!.name,
    }
  }

  it('accepts a visit with BOTH the crew id and the label', async () => {
    await inRolledBackTransaction(sql, async (tx) => {
      const parents = await seedParents(tx)
      const rows = await tx`
        insert into visits (property_id, division_id, service_type, scheduled_date, status, crew_id, assigned_crew)
        values (${parents.propertyId}, ${parents.divisionId}, 'mowing', '2026-08-22', 'scheduled',
                ${parents.crewId}, ${parents.crewName})
        returning id
      `
      expect(rows).toHaveLength(1)
    })
  })

  it('accepts a visit with NEITHER — dispatch has not assigned it yet', async () => {
    // The valid case in the other direction, and it matters: a visit can legitimately be created before
    // anyone decides which crew works it.
    await inRolledBackTransaction(sql, async (tx) => {
      const parents = await seedParents(tx)
      const rows = await tx`
        insert into visits (property_id, division_id, service_type, scheduled_date, status)
        values (${parents.propertyId}, ${parents.divisionId}, 'mowing', '2026-08-22', 'scheduled')
        returning id
      `
      expect(rows).toHaveLength(1)
    })
  })

  it('REJECTS a label with no crew id — the exact defect', async () => {
    await inRolledBackTransaction(sql, async (tx) => {
      const parents = await seedParents(tx)
      await expectRejectedBy('visits_crew_id_and_label_together', () =>
        tx`
          insert into visits (property_id, division_id, service_type, scheduled_date, status, assigned_crew)
          values (${parents.propertyId}, ${parents.divisionId}, 'mowing', '2026-08-22', 'scheduled', 'Crew A')
        `,
      )
    })
  })

  it('REJECTS a crew id with no label', async () => {
    await inRolledBackTransaction(sql, async (tx) => {
      const parents = await seedParents(tx)
      await expectRejectedBy('visits_crew_id_and_label_together', () =>
        tx`
          insert into visits (property_id, division_id, service_type, scheduled_date, status, crew_id)
          values (${parents.propertyId}, ${parents.divisionId}, 'mowing', '2026-08-22', 'scheduled', ${parents.crewId})
        `,
      )
    })
  })
})

describe('DEFECT 2: a duplicate equipment name is rejected case-insensitively', () => {
  // The unit test for this passed against a hand-built error object that did not have the shape the real
  // driver produces — the driver's code lives on `.cause`. Only a real insert proves the index fires.
  it('rejects the same name in different case', async () => {
    await inRolledBackTransaction(sql, async (tx) => {
      const [division] = await tx<{ id: string }[]>`
        insert into divisions (name) values ('Lawncare') returning id
      `
      await tx`
        insert into equipment (name, category, division_id) values ('52 Stander', 'mower_stander', ${division!.id})
      `
      // "52 Stander" and "52 stander" are ONE machine to the operator, and two rows would split its
      // hours across both and make the right-sizing comparison meaningless.
      await expectRejectedBy('equipment_name_unique_ci', () =>
        tx`
          insert into equipment (name, category, division_id) values ('52 STANDER', 'mower_stander', ${division!.id})
        `,
      )
    })
  })

  it('allows the name again once the first row is soft-deleted', async () => {
    // The index is partial (`where deleted_at is null`), which is deliberate: a retired machine must not
    // reserve its name forever. Asserted because a non-partial index would pass the test above and fail
    // this one.
    await inRolledBackTransaction(sql, async (tx) => {
      const [division] = await tx<{ id: string }[]>`
        insert into divisions (name) values ('Lawncare') returning id
      `
      await tx`
        insert into equipment (name, category, division_id, deleted_at)
        values ('52 Stander', 'mower_stander', ${division!.id}, now())
      `
      const rows = await tx`
        insert into equipment (name, category, division_id) values ('52 Stander', 'mower_stander', ${division!.id})
        returning id
      `
      expect(rows).toHaveLength(1)
    })
  })
})

describe('DEFECT 3: a customer can be created from a name alone', () => {
  // `invoice_delivery_method` defaulted to a value its own check constraint forbade with a null
  // `billing_email`, so the minimal insert was impossible — the precise thing TURF-009's design rests on.
  // No test had ever inserted a minimal customer, because no test inserted anything.
  it('accepts a name and nothing else', async () => {
    await inRolledBackTransaction(sql, async (tx) => {
      const rows = await tx<{ invoice_delivery_method: string }[]>`
        insert into customers (name) values ('Phone Call At 7am') returning invoice_delivery_method
      `
      expect(rows).toHaveLength(1)
      // The default must be one the constraint permits without an email.
      expect(rows[0]?.invoice_delivery_method).toBe('mail')
    })
  })

  it('STILL REJECTS emailed invoices with no email address', async () => {
    // BOTH DIRECTIONS. A test that only proved the minimal insert works would have masked the fix
    // removing a real safeguard — the ticket calls this out explicitly, and it is the reason defect 3's
    // repair is trustworthy.
    await inRolledBackTransaction(sql, async (tx) => {
      await expectRejectedBy('customers_email_delivery_requires_email', () =>
        tx`
          insert into customers (name, invoice_delivery_method) values ('No Email Here', 'email')
        `,
      )
    })
  })

  it('accepts emailed invoices when an address is present', async () => {
    await inRolledBackTransaction(sql, async (tx) => {
      const rows = await tx`
        insert into customers (name, invoice_delivery_method, billing_email)
        values ('Has Email', 'email', 'billing@example.com') returning id
      `
      expect(rows).toHaveLength(1)
    })
  })
})
