import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createScratchDatabase, dropScratchDatabase, inRolledBackTransaction, type Sql } from './harness'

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

beforeAll(async () => {
  const created = await createScratchDatabase()
  sql = created.sql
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
      expect(constraint.def, `${constraint.table_name}.${constraint.conname}`).toMatch(/>=\s*\(?0/)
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
          labor_hours, completed_at
        )
        values (
          ${p.propertyId}, ${p.divisionId}, 'mowing', '2026-08-22', 'complete',
          ${p.crewId}, ${p.crewName},
          '2026-08-22T13:00:00Z', 'manual', '2026-08-22T13:45:00Z', 'manual',
          '0.75', '2026-08-22T13:45:00Z'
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
          labor_hours, completed_at
        )
        values (
          ${p.propertyId}, ${p.divisionId}, 'mowing', '2026-08-22', 'complete',
          ${p.crewId}, ${p.crewName},
          '2026-08-22T13:00:00Z', 'manual', '2026-08-22T13:00:00Z', 'manual',
          '0', '2026-08-22T13:00:00Z'
        )
        returning id
      `
      expect(rows).toHaveLength(1)
    })
  })
})
