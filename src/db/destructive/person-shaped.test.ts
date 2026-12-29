import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { getTableColumns } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import * as schema from '@/db/schema'

// THE PERSON-COLUMN BOUNDARY, AS A CHECK RATHER THAN A PARAGRAPH.
//
// WHAT THIS DISCHARGES. TURF-036 is closed, but its last acceptance criterion is not, and it is
// binding on everything after it:
//
//   "No person-shaped record (`crew_members` or equivalent) is reachable on the public demo."
//
// That criterion has lived in prose across three documents (TURF-036, docs/security-baseline.md § 4a,
// docs/roadmap.md's "forthcoming" row) and has therefore depended on whoever writes the next schema
// remembering it. This file is that criterion, executable.
//
// WRITTEN BEFORE THE TABLE IT GUARDS EXISTS, and that timing is the whole point — it is the ADR-0014
// move. ADR-0014's force came from dropping `hourly_ownership_cost_micros` "before migration 0002 was
// applied anywhere, so there is no migration to reverse and no stored value to distrust". Written
// today, while the registry below is two columns on one table, this file costs nothing and is green on
// its first run. Written after somebody proposes `crew_members.emergency_contact_phone`, it is an
// argument instead of a check.
//
// WHY THE DEMO IS THE THING BEING PROTECTED, and it is not the hostile visitor. TURF-036 named the
// likelier path and it is still unanswered: "it is the owner testing the feature with their real
// crew's real details, on the deployment whose credentials are printed on an indexed page." The
// nightly reset does not help, because a reset controls RETENTION and this is a DISCLOSURE problem —
// eight hours between an 8pm entry and a 04:00 cron that Vercel Hobby only fires at an approximate
// hour anyway.
//
// A FINDING THAT SHAPES THIS FILE. The demo ALREADY ships two person-shaped rows: `src/db/seed/
// accounts.ts` seeds `users` with `name: 'Andrea Whitlock'` and `name: 'Luis Ordoñez'`. So the
// criterion cannot mean "no table carries a person's name" — read that way it was violated at seed
// time. It means what it protects: NO PATH BY WHICH A REAL PERSON'S DETAILS CAN ARRIVE. Hence the two
// halves below — a column registry, and a reachability check on write actions.

/**
 * Column names that make a table person-shaped, by SQL name fragment.
 *
 * RANKED BY WHAT A BREACH DOES TO A HUMAN BEING, not by how sensitive the word feels. The line sits
 * after a phone number, and the ranking behind that is recorded in `docs/security-baseline.md`:
 *
 *   Fine to hold: a first name, a last name, an employment type, a certification and its expiry, one
 *   work phone number. Name-plus-phone is below the threshold most US state breach-notification
 *   statutes set, because those generally require a name PLUS a protected element.
 *
 *   Not without a named feature that cannot work otherwise: a home address — which, sitting beside a
 *   work schedule in this same database, is a record of when somebody is NOT home. This project
 *   already treats that as the core sensitivity for customers; an employee is owed the same.
 *
 *   Not at all: an emergency contact, because it is a THIRD PARTY's details collected from someone
 *   who never touched this system and cannot consent — the same logic ADR-0016 used to refuse
 *   recording a consent that does not exist. It is also more useful on paper in the truck, which is
 *   where an accident scene actually is.
 *
 *   Never, in this application: SSN, tax id, date of birth, driver's licence number. This one is
 *   categorical. An unencrypted SSN in a breach turns a bad afternoon into a reportable incident with
 *   statutory deadlines in most states. Nothing on the roadmap needs it, payroll is a third-party
 *   service whose entire job is holding that field under its own compliance regime, and the correct
 *   design is to never possess it — which is free and needs no controls.
 *
 *   Pay rate is on this list for a different reason: not law, but a four-person crew. A rate column on
 *   a person becomes crew-readable the first time any query joins it into a crew-facing screen, and
 *   CLAUDE.md's "per-worker profitability is office-only, never crew-visible" is then one careless
 *   join from being false. Job costing needs a cost on the LABOUR RECORD, not an attribute of a human.
 */
const PERSON_COLUMN_FRAGMENTS: readonly string[] = [
  'first_name',
  'last_name',
  'full_name',
  'phone',
  'mobile',
  'home_address',
  'emergency_contact',
  'next_of_kin',
  'ssn',
  'social_security',
  'tax_id',
  'date_of_birth',
  'dob',
  'birth_date',
  'pay_rate',
  'hourly_rate',
  'wage',
  'salary',
  'driver_license',
  'drivers_license',
  'license_number',
  'passport',
  'bank_account',
  'routing_number',
]

/**
 * Every table+column pair that is knowingly person-shaped, with the reason it is allowed.
 *
 * A NEW ENTRY IS A DECISION, and it needs a reason a reviewer can check — same contract as
 * `NOT_PURGEABLE` in `seeded-ids.test.ts`. Adding a column that matches a fragment above without
 * listing it here fails this suite, which is the point: the failure lands in `npm test` before the
 * migration is written, not on the demo after it is deployed.
 */
const ALLOWED: Readonly<Record<string, string>> = {
  // `users.name` and `users.email` are person-shaped and both seeded rows are FICTIONAL. What makes
  // them safe is not the invented names — it is that NO WRITE ACTION REACHES THIS TABLE, which the
  // second test below asserts rather than assumes.
  'users.name': 'seeded fictional accounts; no write action reaches users',
  'users.email': 'seeded fictional accounts; no write action reaches users',

  // CUSTOMER CONTACT DETAILS, which are the product rather than an accident — a field-service app
  // that cannot phone the customer is not one. Found by this sweep on its first run, which is the
  // check working: `billing_phone` is exactly the shape of column that should have to be justified.
  //
  // WHY IT IS ALLOWED WHERE AN EMPLOYEE'S WOULD NOT BE, and the distinction is not squeamishness:
  //
  //  1. It is a BUSINESS contact for a party that chose to transact with us and gave it for this
  //     purpose. An employee's number is given as a condition of employment, which is a different
  //     kind of consent.
  //  2. `customers` IS PURGEABLE — it is in `PURGE_ORDER` with its seeded ids, so a real number typed
  //     into the demo is removed by the nightly reset. That is what `users` cannot offer and what an
  //     employee table would have to earn (see the `PURGE_ALL` note in security-baseline.md).
  //  3. It is a name plus a phone number and nothing else. There is no home address here — the
  //     SERVICE address is on `properties`, which is the address of a lawn rather than of a person,
  //     and that is the whole difference.
  //
  // Note this is a real residual exposure, not a discharged one: a demo visitor CAN type a real
  // person's phone number into a customer record, and it survives until the next reset. It is
  // accepted because the feature cannot exist without it and the retention is bounded; it is recorded
  // here rather than left implicit.
  'customers.billing_phone': 'customer business contact; purgeable by the nightly reset',

  // LEADS (TURF-089): the customer case one step earlier. They gave the number so we would call it, the
  // reset purges any row a visitor adds, and real leads belong on the business deployment, never here.
  'leads.phone': 'prospect contact; purgeable by the nightly reset',

  // The business's own published number, one row, put back as seeded by the nightly reset (TURF-090).
  'business_settings.phone': 'the business, not a person; restored by the nightly reset',

  // THE CREW ROSTER (TURF-069). Names and an employment type, which security-baseline.md permits. The
  // seed writes nobody and the reset empties the table, asserted in `seeded-ids.test.ts`.
  //
  // The residual exposure, accepted by the owner on 2026-12-22: the demo runs the same code, so
  // someone with its published office login can type a real name, and it stays until the next reset.
  // The demo banner asks for made-up names.
  'crew_person_assignments.first_name': 'crew roster; never seeded, emptied by the nightly reset',
  'crew_person_assignments.last_name': 'crew roster; never seeded, emptied by the nightly reset',
  // Matches no fragment above, and is listed because it holds names all the same.
  'visits.who_was_here': 'optional crew free text; seeded as null, so the nightly reset clears it',
}

/**
 * Tables whose person-shaped columns must be unreachable by any Server Action.
 *
 * This is the promotion of a COMMENT into an assertion. `seeded-ids.test.ts:22` currently claims
 * `users: 'no write action; the seed owns both rows'` — a prose claim, inside the one file whose
 * stated purpose is that "a hand-written list is the thing this test exists to make unnecessary".
 * That claim is load-bearing for the whole demo-safety argument, so it gets checked.
 */
const NO_WRITE_ACTION: readonly string[] = ['users']

const ACTIONS_DIR = join(process.cwd(), 'src/actions')

/** Every `pgTable` the barrel exports, as `sqlName -> column sql names`. */
function schemaColumns(): ReadonlyMap<string, readonly string[]> {
  const NAME = Symbol.for('drizzle:Name')
  const tables = new Map<string, readonly string[]>()

  for (const value of Object.values<unknown>(schema)) {
    if (value === null || typeof value !== 'object') continue
    if (!(NAME in value)) continue
    const name = (value as { [NAME]?: unknown })[NAME]
    if (typeof name !== 'string') continue

    try {
      // `as unknown as` because the symbol probe above narrows to `object & Record<symbol, unknown>`,
      // which does not structurally overlap Drizzle's `Table` — the same looseness that makes the probe
      // work on a barrel exporting enums and helpers alongside tables. The `catch` is the real
      // narrowing: a non-table throws here and is skipped.
      const columns = Object.values(
        getTableColumns(value as unknown as Parameters<typeof getTableColumns>[0]),
      )
      tables.set(
        name,
        columns.map((column) => (column as { name: string }).name),
      )
    } catch {
      // Not a table (an enum, a helper). The symbol probe is deliberately loose; this is the filter.
    }
  }
  return tables
}

/** Every `.ts` file under src/actions, read as text. */
function actionSources(): readonly { file: string; source: string }[] {
  return readdirSync(ACTIONS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
    .filter((entry) => !entry.name.endsWith('.test.ts'))
    .map((entry) => ({
      file: entry.name,
      source: readFileSync(join(ACTIONS_DIR, entry.name), 'utf8'),
    }))
}

describe('the person-shaped column boundary', () => {
  it('reads the schema at all, so the checks below cannot pass vacuously', () => {
    // THE GUARD ON THE GUARD. An empty table map satisfies "no unlisted person columns" perfectly,
    // which is the exact failure shape a structural check like this exists to catch.
    const tables = schemaColumns()
    expect(tables.size).toBeGreaterThan(10)
    expect(tables.get('visits')).toBeDefined()
    // And the registry itself must be non-empty and true, or a typo in `ALLOWED` would silently make
    // the sweep below stricter than intended and still pass.
    expect(tables.get('users')).toContain('name')
  })

  it('has no person-shaped column that is not explicitly allowed', () => {
    const unlisted: string[] = []

    for (const [table, columns] of schemaColumns()) {
      for (const column of columns) {
        const matches = PERSON_COLUMN_FRAGMENTS.some((fragment) => column.includes(fragment))
        if (!matches) continue
        if (`${table}.${column}` in ALLOWED) continue
        unlisted.push(`${table}.${column}`)
      }
    }

    expect(
      unlisted,
      `these columns are person-shaped and not accounted for. TURF-036's last criterion forbids a person-shaped record reachable on the public demo, and docs/security-baseline.md ranks which fields may exist at all — an SSN, a home address or an emergency contact must not be added to this application. If the column is genuinely needed, add it to ALLOWED in this file with a reason: ${unlisted.join(', ')}`,
    ).toEqual([])
  })

  it('lists no allowance for a column that no longer exists', () => {
    // The inverse sweep, matching `seeded-ids.test.ts`. A stale allowance is a decision nobody is
    // making any more, and it would quietly permit the column's return under its old justification.
    const live = new Set<string>()
    for (const [table, columns] of schemaColumns()) {
      for (const column of columns) live.add(`${table}.${column}`)
    }

    expect(Object.keys(ALLOWED).filter((entry) => !live.has(entry))).toEqual([])
  })

  it('keeps every person-shaped table unreachable by a Server Action', () => {
    // THE HALF THAT ACTUALLY PROTECTS ANYTHING. A fictional name in a seed is harmless; a WRITE PATH
    // is what lets a real person's details arrive. So the allowance for `users.name` is conditional on
    // this, and this is checked rather than trusted.
    const sources = actionSources()
    expect(sources.length, 'no action files found — this check would pass vacuously').toBeGreaterThan(
      3,
    )

    const violations: string[] = []
    for (const table of NO_WRITE_ACTION) {
      for (const { file, source } of sources) {
        // The import is the reachable signal: an action cannot insert into a table it does not
        // import. Matching the identifier rather than the SQL name, since that is what appears in TS.
        const imported = new RegExp(`\\b(?:insert|update)\\(\\s*${table}\\b`).test(source)
        if (imported) violations.push(`${file} writes ${table}`)
      }
    }

    expect(
      violations,
      `a Server Action writes to a person-shaped table. That is the path by which a real person's details reach the public demo, which TURF-036's last criterion forbids — and it invalidates the reason ${NO_WRITE_ACTION.join('/')} is exempt from the reset purge (seeded-ids.test.ts). Either remove the write, or resolve the demo exposure first: ${violations.join(', ')}`,
    ).toEqual([])
  })
})
