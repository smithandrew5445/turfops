// THE PROP SHAPE THE ODOMETER GAP REPORT NEEDS (TURF-060).
//
// Declared component-side and imported BY the query, for the same reason
// `equipment-list-view-model.ts` is: components may not import from `@/db/*` (eslint.config.mjs,
// ADR-0001), so the shared contract lives on this side of that line. The query satisfies it; the
// panel renders it; neither owns it alone.
//
// A `.ts` file with no component in it is deliberate — this is the module both layers may import.
//
// The CLASSIFICATION RULE lives here too, not in the query. It is pure, it is the substance of the
// report, and putting it here means a test reaches every branch without a database and the panel could
// re-derive it if it ever needed to.

/**
 * WHAT IS WRONG WITH ONE MACHINE'S DAY, or null when nothing is.
 *
 * The two kinds are DIFFERENT WORK for the office, which is why this is not a boolean:
 *
 *   `missing`       — no reading at all. Urgent, and it DECAYS: somebody has to be asked what the dash
 *                     said while anyone still remembers. A reading nobody can recall is gone, and with
 *                     it the deduction.
 *   `discontinuity` — a reading exists and its start is below the previous end. An odometer does not
 *                     run backwards, so this is a transposed digit. NOT urgent — the number is written
 *                     down and correctable at leisure — but it does not decay either; it stays wrong
 *                     until someone edits it.
 */
export type OdometerGapKind = 'missing' | 'discontinuity'

export function classifyOdometerDay(input: {
  startMiles: number | null
  endMiles: number | null
  previousEndMiles: number | null
}): OdometerGapKind | null {
  // Explicit null checks, NOT truthiness. `0` is a real dash reading on a truck delivered on a
  // rollback, and a `!startMiles` test would classify a brand-new machine as unlogged.
  const hasReading = input.startMiles !== null || input.endMiles !== null

  // NO ROW AT ALL — or a row with no numbers in it, which is the same thing to the office. Mirrors
  // `equipment_daily_logs_at_least_one_reading`, whose reason is that a row carrying a date, a truck
  // and no figure LOOKS like a kept record and would fool this very report.
  //
  // CHECKED FIRST, so an absent reading is never reported as a discontinuity. Getting that order wrong
  // would send the office looking for a number to correct that does not exist.
  if (!hasReading) return 'missing'

  // A START BELOW THE PREVIOUS END. Physically impossible, therefore a typo, therefore worth flagging
  // in a record a deduction is claimed from.
  //
  // ONLY THIS DIRECTION, and the asymmetry is the design. A start ABOVE the previous end means unlogged
  // miles — a day went unrecorded, or someone moved the truck — which is the commonest thing that
  // happens to a mileage log and is not something the office can act on beyond noticing. Flagging it
  // would put a permanently unclearable row on this report, and one of those is enough to teach the
  // office that the screen is noise.
  if (
    input.startMiles !== null &&
    input.previousEndMiles !== null &&
    input.startMiles < input.previousEndMiles
  ) {
    return 'discontinuity'
  }

  return null
}

/** A machine that should have a reading for the day and does not, or does and it looks wrong. */
export type OdometerGapRow = {
  equipmentId: string
  label: string
  category: 'truck' | 'skid_steer'
  /**
   * The crew that held this machine on `logDate`, DERIVED from `crew_equipment_assignments` rather
   * than stored on the log row (ADR-0014, and TURF-060 § Why no crew_id now).
   *
   * NULL IS A REAL AND EXPECTED ANSWER, not an error. Truck 2 in the seed is exactly this: a backup
   * truck with no open assignment. The ticket is explicit that the query must handle it without failing
   * and without inventing an assignment — "a spare truck with no regular crew" is an ordinary state,
   * and the office needs the machine listed even though nobody can be asked about it.
   */
  crewName: string | null
  /** Null when nothing was recorded — which is what `missing` means. */
  startMiles: number | null
  endMiles: number | null
  kind: OdometerGapKind
  /** The reading this start disagrees with, so the office sees both numbers without opening another
   *  screen. Also populated for `missing`, where it reads as "last reading was X" — or null for a
   *  machine nobody has ever logged, which is a different message. */
  previousEndMiles: number | null
}

export type OdometerGapReport = {
  logDate: string
  rows: readonly OdometerGapRow[]
  /** How many odometer-bearing machines were considered, so the panel can say "2 of 3 logged" rather
   *  than only listing failures — "2 missing" reads very differently on a fleet of 3 than of 30. */
  machineCount: number
}
