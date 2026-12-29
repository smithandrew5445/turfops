import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  createScratchDatabase,
  dropScratchDatabase,
  expectRejectedBy,
  inDrizzleTransaction,
  inRolledBackTransaction,
  type Db,
  type Sql,
} from './harness'

// THE MINIMAL-INSERT SWEEP — the test that would have caught defect 3 automatically (TURF-034).
//
// THE RULE IT ENFORCES: for every table, the smallest legal insert must fail — if it fails at all —
// only on a genuinely required `NOT NULL` column with no default. It must NEVER fail on a check
// constraint that contradicts one of the table's own defaults, because that combination makes the
// minimal insert *impossible* and no amount of unit testing can see it.
//
// That is exactly what happened to `customers`: `invoice_delivery_method` defaulted to `'email'` while
// `customers_email_delivery_requires_email` forbade that with a null `billing_email`. A name-only insert
// was unachievable, which is the precise thing TURF-009's "a name is the only required field" design
// rests on. It survived because no test inserted anything.
//
// This sweep is generic and reads the schema at run time, so a table added in a future slice is covered
// the day it exists rather than the day someone remembers to add a test. That property is the whole
// point — the defect class recurs, and a hand-maintained list is what let it recur.

let sql: Sql
let db: Db

beforeAll(async () => {
  const created = await createScratchDatabase()
  sql = created.sql
  db = created.db
})

afterAll(async () => {
  if (sql !== undefined) await dropScratchDatabase(sql)
})

type ColumnInfo = {
  table_name: string
  column_name: string
  is_nullable: 'YES' | 'NO'
  column_default: string | null
}

/**
 * Tables the sweep skips, each for a reason a reviewer can check.
 *
 * Auth tables are Better Auth's shape (ADR-0012) rather than ours to reason about, and every column they
 * require is genuinely required — a session without a token is not a session.
 */
const SKIP: Readonly<Record<string, string>> = {
  users: 'Better Auth owns this shape (ADR-0012)',
  accounts: 'Better Auth owns this shape',
  sessions: 'Better Auth owns this shape; every NOT NULL here is genuinely required',
  verifications: 'Better Auth owns this shape',
  rate_limits: 'Better Auth owns this shape',
  __drizzle_migrations: 'drizzle-kit bookkeeping, not application data',
}

/**
 * Was this check rejecting our PLACEHOLDER rather than a real contradiction?
 *
 * The sweep fills required text columns with `'x'` to get past the not-null gate. That is fine for a
 * free-text column and wrong for a constrained-vocabulary one: `crews.color_tone` is NOT NULL with no
 * default and must be one of five known values, so `'x'` fails `crews_color_tone_known` — a
 * false positive, because the table's own defaults are perfectly self-consistent.
 *
 * The discriminator is whether the failing constraint mentions a column we filled. If it does, we
 * caused it. If it does not, the table's defaults genuinely contradict its rules, which is the defect.
 *
 * This is deliberately narrow rather than a skip-list of constraint names: a list would need updating
 * every time a vocabulary column is added, and forgetting would produce a silent false positive in
 * somebody else's slice.
 */
function isPlaceholderRejection(
  constraintName: string | undefined,
  filled: readonly ColumnInfo[],
): boolean {
  if (constraintName === undefined) return false
  return filled.some((column) => constraintName.includes(column.column_name))
}

describe('every table can be inserted into with its own defaults', () => {
  it('finds the tables, so the sweep cannot pass vacuously', async () => {
    const rows = await sql<{ table_name: string }[]>`
      select table_name from information_schema.tables where table_schema = 'public'
    `
    expect(rows.length).toBeGreaterThan(10)
  })

  it('no table has a default that its own check constraints forbid', async () => {
    // THE SWEEP. For each table, insert using only its defaults and classify what happens:
    //   - success                     → the defaults are self-consistent. Good.
    //   - not-null violation          → a genuinely required column. Expected and fine.
    //   - foreign-key violation       → a required parent. Expected and fine.
    //   - CHECK CONSTRAINT VIOLATION  → THE DEFECT. The table's own defaults contradict its own rules.
    //
    // Postgres error codes: 23502 not-null, 23503 FK, 23514 check, 23505 unique.
    //
    // A BARE `default values` IS NOT ENOUGH, and finding that out is why this loop looks the way it
    // does. Reverting migration 0004 to reproduce defect 3 failed ten OTHER tests — the ones that
    // insert a customer as setup — but this sweep still passed, because `customers.name` is NOT NULL
    // and Postgres reports 23502 and stops before it ever evaluates the check constraint. A sweep that
    // exits on the first required column can never see the defect it exists to find.
    //
    // So required text columns are FILLED with a placeholder, which pushes the insert past the
    // not-null gate and lets the check constraints actually run. Anything still unsatisfiable (a
    // required FK, a required enum, a required timestamp) falls through to 23502/23503 and is treated as
    // legitimate, exactly as before.
    const tables = await sql<{ table_name: string }[]>`
      select table_name from information_schema.tables
      where table_schema = 'public' and table_type = 'BASE TABLE'
      order by table_name
    `

    const columns = await sql<ColumnInfo[]>`
      select table_name, column_name, is_nullable, column_default
      from information_schema.columns
      where table_schema = 'public' and data_type in ('text', 'character varying')
      order by table_name, ordinal_position
    `

    const contradictions: string[] = []

    for (const { table_name: table } of tables) {
      if (table in SKIP) continue

      // Required text columns with no default: fill them so the not-null gate does not mask a check.
      const required = columns.filter(
        (column) =>
          column.table_name === table &&
          column.is_nullable === 'NO' &&
          column.column_default === null,
      )

      await inRolledBackTransaction(sql, async (tx) => {
        try {
          if (required.length === 0) {
            await tx.unsafe(`insert into "${table}" default values`)
          } else {
            const names = required.map((column) => `"${column.column_name}"`).join(', ')
            const values = required.map(() => `'x'`).join(', ')
            await tx.unsafe(`insert into "${table}" (${names}) values (${values})`)
          }
        } catch (error) {
          const code = (error as { code?: string }).code
          const constraint = (error as { constraint_name?: string }).constraint_name
          if (code === '23514' && !isPlaceholderRejection(constraint, required)) {
            contradictions.push(
              `${table}: its own defaults violate check constraint "${constraint ?? 'unknown'}"`,
            )
          }
          // 23502 / 23503 / 23505 are all legitimate — a required column this loop cannot synthesise, a
          // required parent, or a uniqueness rule a placeholder insert cannot satisfy.
        }
      })
    }

    // If this fails, a table cannot be inserted into using its own defaults. That is the migration-0004
    // defect class, and it is unfixable from application code — the row is simply unachievable.
    expect(contradictions).toEqual([])
  })
})

describe('money columns refuse negative values', () => {
  // There are check constraints for this and nothing tested them. Money is `bigint` microdollars
  // (ADR-0005), so a negative is not a rounding artefact — it is a sign error that would flow straight
  // into revenue-per-hour and an invoice total.
  it('every *_micros column with a non-negative constraint actually enforces it', async () => {
    const constraints = await sql<{ conname: string; table_name: string; def: string }[]>`
      select c.conname, t.relname as table_name, pg_get_constraintdef(c.oid) as def
      from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      where c.contype = 'c'
        and c.connamespace = 'public'::regnamespace
        and pg_get_constraintdef(c.oid) like '%micros%'
      order by t.relname, c.conname
    `

    // A floor, not an exact count: the point is that these constraints exist and are found, so a
    // migration that dropped them all would fail here.
    expect(constraints.length).toBeGreaterThanOrEqual(4)

    // And each one is a `>= 0` guard rather than something else that happens to mention micros.
    for (const constraint of constraints) {
      expect(constraint.def, `${constraint.table_name}.${constraint.conname}`).toMatch(/>=?\s*\(?0/)
    }
  })

  it('rejects a negative revenue on a real insert', async () => {
    await inRolledBackTransaction(sql, async (tx) => {
      const [division] = await tx<{ id: string }[]>`
        insert into divisions (name) values ('Lawncare') returning id
      `
      const [customer] = await tx<{ id: string }[]>`
        insert into customers (name) values ('Negative Test') returning id
      `
      const [property] = await tx<{ id: string }[]>`
        insert into properties (customer_id, address_line1, city, state, postal_code)
        values (${customer!.id}, '1 Test Way', 'Carmel', 'IN', '46033') returning id
      `

      let rejected = false
      try {
        await tx`
          insert into visits (property_id, division_id, service_type, scheduled_date, status, revenue_micros)
          values (${property!.id}, ${division!.id}, 'mowing', '2026-08-22', 'scheduled', ${-1_000_000})
        `
      } catch (error) {
        rejected = true
        expect((error as Error).message).toContain('visits_revenue_non_negative')
      }
      expect(rejected, 'a negative revenue was accepted').toBe(true)
    })
  })

  it('accepts zero revenue, because a seasonal-flat push legitimately bills nothing per visit', async () => {
    // The other direction, and it is a real domain case rather than symmetry: a seasonal contract is
    // billed once, so an individual push generates no separate revenue. A `> 0` constraint here would be
    // wrong, and this is what would catch someone tightening it.
    await inRolledBackTransaction(sql, async (tx) => {
      const [division] = await tx<{ id: string }[]>`
        insert into divisions (name) values ('Snow') returning id
      `
      const [customer] = await tx<{ id: string }[]>`
        insert into customers (name) values ('Seasonal Flat') returning id
      `
      const [property] = await tx<{ id: string }[]>`
        insert into properties (customer_id, address_line1, city, state, postal_code)
        values (${customer!.id}, '2 Test Way', 'Carmel', 'IN', '46033') returning id
      `
      const rows = await tx`
        insert into visits (property_id, division_id, service_type, scheduled_date, status, revenue_micros)
        values (${property!.id}, ${division!.id}, 'snow', '2026-01-14', 'scheduled', 0)
        returning id
      `
      expect(rows).toHaveLength(1)
    })
  })
})

describe('a visit cannot reach complete without its job-costing record', () => {
  // `visits_complete_requires_costing` is the guard that stops a completed visit existing without the
  // who / when / how-long that every downstream analysis divides by. It is among the most load-bearing
  // constraints in the schema and nothing exercised it.
  async function parents(tx: Sql) {
    const [division] = await tx<{ id: string }[]>`
      insert into divisions (name) values ('Lawncare') returning id
    `
    const [crew] = await tx<{ id: string; name: string }[]>`
      insert into crews (name, color_tone) values ('Crew A', 'complete') returning id, name
    `
    const [customer] = await tx<{ id: string }[]>`
      insert into customers (name) values ('Costing Test') returning id
    `
    const [property] = await tx<{ id: string }[]>`
      insert into properties (customer_id, address_line1, city, state, postal_code)
      values (${customer!.id}, '3 Test Way', 'Carmel', 'IN', '46033') returning id
    `
    return { divisionId: division!.id, crewId: crew!.id, crewName: crew!.name, propertyId: property!.id }
  }

  it('REJECTS a complete visit with no crew size, because labour hours would have no denominator', async () => {
    // TURF-020. `labor_hours` is (departure - arrival) x crew size, so a completed visit without
    // the headcount stores a number nothing can check — the exact defect that ticket removed.
    await inRolledBackTransaction(sql, async (tx) => {
      const p = await parents(tx)
      await expectRejectedBy('visits_complete_requires_costing', () =>
        tx`
          insert into visits (
            property_id, division_id, service_type, scheduled_date, status,
            crew_id, assigned_crew, arrival_at, arrival_source, departure_at, departure_source,
            labor_hours, completed_at
          )
          values (
            ${p.propertyId}, ${p.divisionId}, 'mowing', '2026-08-22', 'complete',
            ${p.crewId}, ${p.crewName},
            '2026-08-22T13:00:00Z', 'manual', '2026-08-22T13:45:00Z', 'manual',
            '0.75', '2026-08-22T13:45:00Z'
          )
        `,
      )
    })
  })

  it('REJECTS a complete visit with no arrival, departure or labour hours', async () => {
    await inRolledBackTransaction(sql, async (tx) => {
      const p = await parents(tx)
      let rejected = false
      try {
        await tx`
          insert into visits (property_id, division_id, service_type, scheduled_date, status)
          values (${p.propertyId}, ${p.divisionId}, 'mowing', '2026-08-22', 'complete')
        `
      } catch (error) {
        rejected = true
        expect((error as Error).message).toContain('visits_complete_requires_costing')
      }
      expect(rejected, 'a complete visit with no costing record was accepted').toBe(true)
    })
  })

  it('accepts a complete visit that carries the whole record', async () => {
    await inRolledBackTransaction(sql, async (tx) => {
      const p = await parents(tx)
      const rows = await tx`
        insert into visits (
          property_id, division_id, service_type, scheduled_date, status,
          crew_id, assigned_crew, arrival_at, arrival_source, departure_at, departure_source,
          labor_hours, crew_size, completed_at
        )
        values (
          ${p.propertyId}, ${p.divisionId}, 'mowing', '2026-08-22', 'complete',
          ${p.crewId}, ${p.crewName},
          '2026-08-22T13:00:00Z', 'manual', '2026-08-22T13:45:00Z', 'manual',
          '0.75', 1, '2026-08-22T13:45:00Z'
        )
        returning id
      `
      expect(rows).toHaveLength(1)
    })
  })

  it('accepts ZERO labour hours, which is legal and honest', async () => {
    // Migration 0001 exists specifically to permit this: a crew who completes a stop they never formally
    // started records a real span of zero rather than failing validation. A `> 0` constraint would make
    // that path impossible, and this is the test that would catch it being reintroduced.
    await inRolledBackTransaction(sql, async (tx) => {
      const p = await parents(tx)
      const rows = await tx`
        insert into visits (
          property_id, division_id, service_type, scheduled_date, status,
          crew_id, assigned_crew, arrival_at, arrival_source, departure_at, departure_source,
          labor_hours, crew_size, completed_at
        )
        values (
          ${p.propertyId}, ${p.divisionId}, 'mowing', '2026-08-22', 'complete',
          ${p.crewId}, ${p.crewName},
          '2026-08-22T13:00:00Z', 'manual', '2026-08-22T13:00:00Z', 'manual',
          '0', 2, '2026-08-22T13:00:00Z'
        )
        returning id
      `
      expect(rows).toHaveLength(1)
    })
  })
})

describe('labour hours reconcile with the timestamps and the headcount', () => {
  // TURF-020, and the constraint the whole ticket turns on. `labor_hours` is DEFINED as
  // (departure - arrival) x crew_size, and before this the crew size was nowhere in the database —
  // so the one number every profitability query divides by could not be checked against the
  // timestamps that supposedly produced it.
  //
  // THE FAILURE IT PREVENTS is a wrong business decision, not a wrong pixel: the owner reads
  // Larkhaven Commons at $34/hr against a $50 threshold and cannot tell whether the account is
  // unprofitable or the data is wrong. He drops a good customer or keeps a bad one.
  async function parents(tx: Sql) {
    const [division] = await tx<{ id: string }[]>`
      insert into divisions (name) values ('Lawncare') returning id
    `
    const [crew] = await tx<{ id: string; name: string }[]>`
      insert into crews (name, color_tone) values ('Crew A', 'complete') returning id, name
    `
    const [customer] = await tx<{ id: string }[]>`
      insert into customers (name) values ('Reconcile Test') returning id
    `
    const [property] = await tx<{ id: string }[]>`
      insert into properties (customer_id, address_line1, city, state, postal_code)
      values (${customer!.id}, '4 Test Way', 'Carmel', 'IN', '46033') returning id
    `
    return { divisionId: division!.id, crewId: crew!.id, crewName: crew!.name, propertyId: property!.id }
  }

  /** A completed visit spanning `minutes`, with the given headcount and stored labour hours. */
  async function complete(tx: Sql, minutes: number, crewSize: number, laborHours: string) {
    const p = await parents(tx)
    const departure = new Date(Date.parse('2026-08-22T13:00:00Z') + minutes * 60_000).toISOString()
    return tx`
      insert into visits (
        property_id, division_id, service_type, scheduled_date, status,
        crew_id, assigned_crew, arrival_at, arrival_source, departure_at, departure_source,
        labor_hours, crew_size, completed_at
      )
      values (
        ${p.propertyId}, ${p.divisionId}, 'mowing', '2026-08-22', 'complete',
        ${p.crewId}, ${p.crewName},
        '2026-08-22T13:00:00Z', 'manual', ${departure}, 'manual',
        ${laborHours}, ${crewSize}, ${departure}
      )
      returning id
    `
  }

  it('accepts the ticket’s own example: 1.93 hours on a 58-minute two-person visit', async () => {
    // THE ROUNDING CASE, and the reason the tolerance carries an epsilon at all. 58 minutes x 2
    // people is 1.9333... hours, which numeric(6,2) stores as 1.93 — very slightly ABOVE nothing,
    // but a naive `<=` against the exact product would still pass here. The case that needs the
    // epsilon is the round-UP: see the next test.
    await inRolledBackTransaction(sql, async (tx) => {
      const rows = await complete(tx, 58, 2, '1.93')
      expect(rows).toHaveLength(1)
    })
  })

  it('accepts a value rounded UP past the exact product, which is why the epsilon exists', async () => {
    // 50 minutes x 1 person = 0.8333... hours, stored as 0.83. But 5 minutes x 1 = 0.0833 -> 0.08,
    // and 1 minute x 1 = 0.01666 -> 0.02, which EXCEEDS the exact product 0.0167. Without the 0.01
    // headroom a one-minute salt pass — the most common short job in this trade — would be rejected
    // by the constraint meant to protect its data.
    await inRolledBackTransaction(sql, async (tx) => {
      const rows = await complete(tx, 1, 1, '0.02')
      expect(rows).toHaveLength(1)
    })
  })

  it('accepts LESS than the product, because breaks and a hand leaving early are real', async () => {
    // The asymmetry, and it is deliberate. Two people on site for two hours who took a fuel stop
    // legitimately worked less than 4.0 worker-hours, and the foreman must be able to record that —
    // the column exists as an override precisely so he can. There is no lower bound beyond zero.
    await inRolledBackTransaction(sql, async (tx) => {
      const rows = await complete(tx, 120, 2, '3.25')
      expect(rows).toHaveLength(1)
    })
  })

  it('REJECTS more hours than the crew could physically have worked', async () => {
    // Three people cannot work 8 hours in a 2-hour window. This is the typo, the units error, or the
    // crew size that does not match who actually came — the unauditable number TURF-020 removes.
    await inRolledBackTransaction(sql, async (tx) => {
      await expectRejectedBy('visits_labor_hours_reconcile', () => complete(tx, 120, 3, '8.00'))
    })
  })

  it('REJECTS the ticket’s exact scenario: 6.00 hours on a 3-hour one-person visit', async () => {
    // Straight from the ticket: "labor_hours reads 6.0. Was that two people for 3 hours, or three
    // for 2, or one person for 6 with a data-entry error?" With crew_size recorded the question is
    // answerable, and this combination is now simply refused.
    await inRolledBackTransaction(sql, async (tx) => {
      await expectRejectedBy('visits_labor_hours_reconcile', () => complete(tx, 180, 1, '6.00'))
    })
  })

  it('accepts that same 6.00 once the headcount explains it', async () => {
    // Both directions. Two people for 3 hours IS 6.0 worker-hours, and the constraint must not
    // reject correct data — otherwise the fix would block the real case it was written to describe.
    await inRolledBackTransaction(sql, async (tx) => {
      const rows = await complete(tx, 180, 2, '6.00')
      expect(rows).toHaveLength(1)
    })
  })

  it('REJECTS a crew of zero, and a crew of 40', async () => {
    await inRolledBackTransaction(sql, async (tx) => {
      await expectRejectedBy('visits_crew_size_plausible', () => complete(tx, 60, 0, '0.00'))
    })
    await inRolledBackTransaction(sql, async (tx) => {
      // Above the ceiling. A fat-fingered headcount would otherwise divide every per-worker figure
      // for that week by an order of magnitude.
      await expectRejectedBy('visits_crew_size_plausible', () => complete(tx, 60, 40, '40.00'))
    })
  })

  it('accepts a zero-duration visit with a real headcount, because the salt pass is legal', async () => {
    // Start and Complete inside one minute truncates to 0.00 honestly, and no floor is ever applied
    // (resolveCompletion explains why a floor corrupts job costing). The reconcile guard must not
    // turn that honest record into a validation error: 0.00 <= 0 x crew_size + 0.01 holds.
    await inRolledBackTransaction(sql, async (tx) => {
      const rows = await complete(tx, 0, 2, '0.00')
      expect(rows).toHaveLength(1)
    })
  })
})

describe('an assist records how many people came, not just that help arrived', () => {
  // The same gap one level down. "Crew 1 helped for 2 hours" is 2 worker-hours or 6 depending on
  // whether one hand or three came over — and those hours are subtracted from one crew's
  // productivity and added to another's, so the error moves the number in BOTH directions.
  async function assistParents(tx: Sql) {
    const [division] = await tx<{ id: string }[]>`
      insert into divisions (name) values ('Lawncare') returning id
    `
    const [primary] = await tx<{ id: string; name: string }[]>`
      insert into crews (name, color_tone) values ('Crew A', 'complete') returning id, name
    `
    const [helper] = await tx<{ id: string; name: string }[]>`
      insert into crews (name, color_tone) values ('Crew B', 'snow') returning id, name
    `
    const [customer] = await tx<{ id: string }[]>`
      insert into customers (name) values ('Assist Test') returning id
    `
    const [property] = await tx<{ id: string }[]>`
      insert into properties (customer_id, address_line1, city, state, postal_code)
      values (${customer!.id}, '5 Test Way', 'Carmel', 'IN', '46033') returning id
    `
    const [visit] = await tx<{ id: string }[]>`
      insert into visits (
        property_id, division_id, service_type, scheduled_date, status,
        crew_id, assigned_crew, arrival_at, arrival_source, departure_at, departure_source,
        labor_hours, crew_size, completed_at
      )
      values (
        ${property!.id}, ${division!.id}, 'mowing', '2026-08-22', 'complete',
        ${primary!.id}, ${primary!.name},
        '2026-08-22T13:00:00Z', 'manual', '2026-08-22T15:00:00Z', 'manual',
        '4.00', 2, '2026-08-22T15:00:00Z'
      )
      returning id
    `
    return { visitId: visit!.id, helperId: helper!.id, helperName: helper!.name }
  }

  it('records hours and a headcount together', async () => {
    await inRolledBackTransaction(sql, async (tx) => {
      const p = await assistParents(tx)
      const rows = await tx`
        insert into visit_crew_assists (visit_id, crew_id, assisting_crew, labor_hours, assisting_crew_size)
        values (${p.visitId}, ${p.helperId}, ${p.helperName}, '2.00', 2)
        returning id
      `
      expect(rows).toHaveLength(1)
    })
  })

  it('still accepts hours with NO headcount — partial knowledge beats none', async () => {
    // Deliberate, and the column comment says so: the office may know Crew 1 helped for two hours
    // without knowing how many came. Forcing the pair would mean recording nothing at all.
    await inRolledBackTransaction(sql, async (tx) => {
      const p = await assistParents(tx)
      const rows = await tx`
        insert into visit_crew_assists (visit_id, crew_id, assisting_crew, labor_hours)
        values (${p.visitId}, ${p.helperId}, ${p.helperName}, '2.00')
        returning id
      `
      expect(rows).toHaveLength(1)
    })
  })

  it('REJECTS a headcount with no hours, which records nothing usable', async () => {
    // The other direction is not symmetric: 3 people for an unknown duration cannot be added to
    // anyone's worker-hours, so it is a number that looks like data and is not.
    await inRolledBackTransaction(sql, async (tx) => {
      const p = await assistParents(tx)
      await expectRejectedBy('visit_crew_assists_size_needs_hours', () =>
        tx`
          insert into visit_crew_assists (visit_id, crew_id, assisting_crew, assisting_crew_size)
          values (${p.visitId}, ${p.helperId}, ${p.helperName}, 3)
        `,
      )
    })
  })
})
