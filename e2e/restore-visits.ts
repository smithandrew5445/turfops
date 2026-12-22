import postgres from 'postgres'

import { statusEventRows, TODAY, visitRows } from '@/db/seed/data'

// RESTORING THE VISIT ROWS THE CREW SPECS MUTATE, FROM THE SEED'S OWN DEFINITION.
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
// fails while pointing at the wrong thing. So the specs keep their real writes and hand the rows back.
//
// ─────────────────────────────────────────────────────────────────────────────────────────────────
// REWRITTEN 2026-08-24 (TURF-046). THE SNAPSHOT VERSION OF THIS FILE DESTROYED THE DEMO.
//
// It used to `snapshotVisits(date)` in `beforeAll` and restore that snapshot in `afterAll`. Two specs
// use it — `offline-queue.spec.ts` and `crew-size.spec.ts` — both in the `field-mobile` project, in
// DIFFERENT FILES, therefore DIFFERENT PLAYWRIGHT WORKERS, with `fullyParallel: true`. So:
//
//   worker A  snapshot(clean) ─ completes a visit ─────────────── restore(clean)      ✓
//   worker B                  snapshot(A's residue!) ─ ... ────── restore(residue)    ✗
//
// Worker B captured worker A's in-flight mutation AS THE ORIGINAL and then wrote it back permanently.
// The seeded `in_progress` row at 2207 Birch Hollow Way — the one the office "who is on site" view and
// the crew close-out screen both need — was left `complete` with `crew_size 4` and 14.84 fabricated
// labor hours. Verified in the database, not inferred.
//
// AND `db:reset-demo` COULD NOT SEE IT. That tool deletes rows which should not exist; it reported
// `0 non-seeded row(s) removed` while the damage sat inside a seeded row's columns. A destructive bug
// invisible to the cleanup tool built for exactly this is why it went unnoticed for days.
//
// THE FIX IS NOT COORDINATION, IT IS REMOVING THE SHARED MUTABLE STATE. There is nothing to snapshot:
// the correct value of every one of these columns is already written down in `src/db/seed/data.ts`, in
// the file the demo is defined by. Restoring from THAT is idempotent, worker-count-independent, and
// cannot capture another worker's residue because it never reads the database at all.
//
// A snapshot answers "what did it look like a moment ago", which is the wrong question when a sibling
// worker is mid-write. The right question is "what does the seed say it should be", and that has one
// answer regardless of who is running.
// ─────────────────────────────────────────────────────────────────────────────────────────────────
//
// Deliberately raw `postgres` rather than the Drizzle client in src/db: that module is `server-only`
// and carries the hot-reload pool singleton, neither of which belongs in a Playwright worker.
// `src/db/seed/data.ts` imports only schema and pure helpers, so it is safe here — verified, and it is
// the reason this approach is available at all.

/** The columns a crew write can touch. Nothing else is restored, so this cannot revert an unrelated
 *  change made by something else. */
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
  'who_was_here',
  'equipment_used',
  'crew_note',
  'accumulation_inches',
  'materials_used',
  // TURF-028 (d). A crew completion on a no-salt property writes this too, and the moment a spec taps
  // one, a restore that omitted the column would leave the demo carrying a reason for a storm that the
  // seed says had a different one — or an explanation on a row the seed leaves unexplained. Added
  // BEFORE such a spec exists, because the failure would present as the seed being wrong.
  'no_salt_exception_reason',
  'completed_at',
  'skip_reason',
  'skip_note',
  'is_billable',
  'assigned_crew',
  // TURF-014. The snow-capture spec borrows today's seeded treatment stop as a snow stop, because every
  // seeded snow visit is Dec-Mar and a control that renders only on snow is otherwise unreachable for
  // most of the year. Restored in the SAME update as `accumulation_inches`, so the row never passes
  // through "treatment with a depth", which `visits_accumulation_snow_only` would refuse.
  'service_type',
] as const

/** camelCase seed field ↔ snake_case column, for the columns above. Explicit rather than derived by
 *  regex: a silent mismatch here restores a column to `undefined`, which is the failure this rewrite
 *  exists to prevent, and an explicit map fails loudly at type-check instead. */
const COLUMN_SOURCE = {
  status: 'status',
  arrival_at: 'arrivalAt',
  arrival_source: 'arrivalSource',
  departure_at: 'departureAt',
  departure_source: 'departureSource',
  labor_hours: 'laborHours',
  crew_size: 'crewSize',
  who_was_here: 'whoWasHere',
  equipment_used: 'equipmentUsed',
  crew_note: 'crewNote',
  accumulation_inches: 'accumulationInches',
  materials_used: 'materialsUsed',
  no_salt_exception_reason: 'noSaltExceptionReason',
  completed_at: 'completedAt',
  skip_reason: 'skipReason',
  skip_note: 'skipNote',
  is_billable: 'isBillable',
  assigned_crew: 'assignedCrew',
  service_type: 'serviceType',
} as const satisfies Record<(typeof MUTABLE_COLUMNS)[number], string>

function connect() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set; the crew specs need a real database.')
  // One connection, and closed by the caller. `max: 1` keeps a Playwright worker from competing with
  // the dev server for a small instance's connection limit.
  return postgres(url, { max: 1, onnotice: () => {} })
}

/**
 * Restores every seeded visit on the business-local current day to the values `src/db/seed/data.ts`
 * declares, and deletes status events the seed does not define.
 *
 * IDEMPOTENT AND SAFE TO CALL CONCURRENTLY. Two workers running this at once write identical values,
 * so the interleaving does not matter — which is the entire point of the rewrite. There is no
 * `snapshotVisits` counterpart any more, deliberately: a function whose result depends on when it ran
 * is the defect, so leaving it available would leave the trap available.
 *
 * SCOPED TO THE SEEDED DAY AND TO SEEDED IDS. A visit booked by another spec under its own marker is
 * not in `visitRows` and is not touched — those specs clean up after themselves by prefix, and this
 * must not interfere with that.
 */
export async function restoreSeededVisits(): Promise<void> {
  const todaysVisits = visitRows.filter((visit) => visit.scheduledDate === TODAY)
  if (todaysVisits.length === 0) return

  const sql = connect()
  try {
    await sql.begin(async (tx) => {
      for (const visit of todaysVisits) {
        const values: Record<string, unknown> = {}
        for (const column of MUTABLE_COLUMNS) {
          // `?? null` matters: a seeded `scheduled` row has no `arrivalAt` field at all, and the
          // column must go back to NULL rather than being left as whatever a test wrote. Omitting it
          // is how a "restore" leaves a completion behind.
          values[column] = (visit as Record<string, unknown>)[COLUMN_SOURCE[column]] ?? null
        }
        await tx`update visits set ${tx(values)} where id = ${visit.id}`
      }

      // STATUS EVENTS BY EXCLUSION AGAINST THE SEED, not against a snapshot. The old version deleted
      // "anything not present when I started", which under parallel workers meant deleting a sibling's
      // legitimate rows. This deletes anything the seed does not define for a seeded visit, which is
      // the statement actually intended and does not depend on when it runs.
      const seededIds = todaysVisits.map((visit) => visit.id)
      await tx`
        delete from visit_status_events
        where visit_id in ${tx(seededIds)}
          and id not in (
            select unnest(${tx.array(seededEventIdsFor(seededIds))}::uuid[])
          )
      `
    })
  } finally {
    await sql.end()
  }
}

/** The status-event ids the seed declares for the given visits. Imported rather than queried, for the
 *  same reason the column values are: a query would see a sibling worker's in-flight rows. */
function seededEventIdsFor(visitIds: readonly string[]): string[] {
  const wanted = new Set(visitIds)
  const ids: string[] = []
  for (const event of statusEventRows) {
    // `id` is optional on the insert type (the column defaults), so narrow rather than assert. An event
    // the seed declares WITHOUT an explicit id cannot be matched here anyway — and every seeded event
    // does carry one via `seedId`, so this filter removes nothing today. It exists so that adding one
    // without an id degrades to "this event gets deleted and re-seeded" instead of a crash inside a
    // cleanup hook, where the failure would be attributed to whichever test ran last.
    if (wanted.has(event.visitId) && typeof event.id === 'string') ids.push(event.id)
  }
  return ids
}
