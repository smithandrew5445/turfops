import postgres from 'postgres'

// SNAPSHOT AND RESTORE FOR THE VISIT ROWS THE OFFLINE SPEC MUTATES.
//
// WHY THIS EXISTS, stated plainly because it was a mistake I made and had to undo: the offline queue
// spec has to perform a REAL write to be worth anything. TURF-013's whole claim is "the crew's tap
// reaches Postgres exactly once", and a test that stubs the Server Action proves nothing about that.
//
// But the seeded day is also the demo the owner presents from, and it is deliberately mid-route —
// three stops complete, one in progress, two scheduled. My first version of the spec completed Crew
// A's entire route and left it that way. Everything passed once and then:
//
//   - the demo was gone,
//   - `screens.spec.ts` and `sign-in.spec.ts` failed on the next run, because both assert against a
//     route that still has work on it,
//   - and the offline spec's own first test had no startable stop left.
//
// A suite that only passes against a database it has already ruined is worse than no coverage: it
// fails while pointing at the wrong thing. So the spec keeps its real write and hands back the rows
// it touched.
//
// Deliberately raw `postgres` rather than the Drizzle client in src/db: that module is `server-only`
// and carries the hot-reload pool singleton, neither of which belongs in a Playwright worker.

/** The columns a crew write can touch. Nothing else is snapshotted, so a restore cannot silently
 *  revert an unrelated change made by something else. */
const MUTABLE_COLUMNS = [
  'status',
  'arrival_at',
  'arrival_source',
  'departure_at',
  'departure_source',
  'labor_hours',
  // TURF-020. A crew completion writes this, so a restore that omitted it would leave the seeded
  // day's headcounts rewritten by whatever the last test run happened to tap — and `crew_size` is
  // exactly the column the seed's own `labor_hours` reconcile against, so the leftover would make the
  // demo's most carefully constructed rows fail their own check constraint on the next re-seed.
  'crew_size',
  'equipment_used',
  'crew_note',
  'accumulation_inches',
  'materials_used',
  'completed_at',
  'skip_reason',
  'skip_note',
  'is_billable',
  'assigned_crew',
] as const

export type VisitSnapshot = {
  rows: readonly Record<string, unknown>[]
  /** Event ids that existed BEFORE the spec ran. Anything else is ours to delete. */
  eventIds: readonly string[]
}

function connect() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set; the offline spec needs a real database.')
  // One connection, and closed by the caller. `max: 1` keeps a Playwright worker from competing with
  // the dev server for a small instance's connection limit.
  return postgres(url, { max: 1, onnotice: () => {} })
}

/** Snapshots every visit on `date`, plus which status events already existed. */
export async function snapshotVisits(date: string): Promise<VisitSnapshot> {
  const sql = connect()
  try {
    const rows = await sql`
      select id, ${sql(MUTABLE_COLUMNS as unknown as string[])}
      from visits
      where scheduled_date = ${date}
    `
    const events = await sql`
      select e.id
      from visit_status_events e
      join visits v on v.id = e.visit_id
      where v.scheduled_date = ${date}
    `
    return {
      rows: rows as unknown as Record<string, unknown>[],
      eventIds: events.map((event) => String(event.id)),
    }
  } finally {
    await sql.end()
  }
}

/**
 * Puts the rows back exactly as snapshotted and deletes any status event the spec created.
 *
 * The events are deleted by EXCLUSION rather than by matching the idempotency key against a
 * `seed:%` pattern. The pattern version worked but was fragile in the wrong direction — it assumed
 * every legitimate pre-existing event carries a seed-shaped key, so a future fixture or a manual
 * office action would be silently destroyed by a test cleanup. "Delete what was not there before" is
 * the statement actually being made.
 */
export async function restoreVisits(date: string, snapshot: VisitSnapshot): Promise<void> {
  const sql = connect()
  try {
    await sql.begin(async (tx) => {
      if (snapshot.eventIds.length > 0) {
        await tx`
          delete from visit_status_events
          where visit_id in (select id from visits where scheduled_date = ${date})
            and id not in ${tx(snapshot.eventIds)}
        `
      }

      for (const row of snapshot.rows) {
        const { id, ...values } = row
        await tx`update visits set ${tx(values)} where id = ${id as string}`
      }
    })
  } finally {
    await sql.end()
  }
}
