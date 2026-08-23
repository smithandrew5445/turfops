// CREW SIZE: the bounds, and how a stop's starting count is chosen (TURF-020).
//
// Pure and dependency-free so both the Server Component that resolves the initial value and the
// client stepper can import it without either pulling the other's environment in. The bounds are
// also the thing three layers must agree on, so they are stated once here rather than three times.

/**
 * MATCHES `visits_crew_size_plausible` AND `crewSize` IN visits.schema.ts EXACTLY.
 *
 * Three copies of a bound is usually a smell; here each one fails differently and that is the point.
 * The database is the guarantee. The Zod schema turns a violation into an inline field error rather
 * than a 500 (ADR-0003). These two disable the stepper's buttons, so the crew never produces a value
 * the other two would reject — a control that lets you reach an invalid state and then refuses it is
 * a worse control than one that stops at the edge.
 *
 * A test asserts all three agree, because the failure mode of drift is silent: a stepper that goes
 * to 25 against a constraint that stops at 20 is a completion the crew cannot save and cannot
 * diagnose.
 */
export const CREW_SIZE_MIN = 1
export const CREW_SIZE_MAX = 20

/**
 * The count a stop starts at, before the crew touches anything.
 *
 * WHY NOT 1. A default of 1 makes the WRONG answer free and the right one a chore: a three-person
 * crew would have to tap twice at every stop on an eleven-stop route, and a control that charges for
 * honesty gets ignored. Since `labor_hours` is derived from this, an ignored stepper does not
 * degrade gracefully — it silently divides the day's cost by three.
 *
 * WHY THE PREVIOUS COMPLETED STOP. Crew composition is a property of the DAY, not of the stop: a
 * crew of three does not become a crew of one between addresses. So the day's own established count
 * is the best available prior, and it comes from data the crew themselves entered rather than from a
 * nominal size on `crews` — which TURF-031 deliberately did not add, precisely so no report could
 * mistake a nominal figure for a measured one.
 *
 * WHY NOT THE MOST RECENT VISIT AT THIS PROPERTY. That would be last week's crew, which is a
 * different set of people, and on a snow night it would be a subcontractor who is not here tonight.
 * Today's route is the only source that is about the people currently in the truck.
 *
 * FALLS BACK TO 1 ON THE FIRST STOP OF THE DAY, where there is no prior. That is the one stop where
 * a crew must genuinely set the number, and it is also the stop where they are freshest — which is
 * the right place to put the day's single unavoidable interaction.
 */
export function resolveInitialCrewSize(
  /** Crew sizes from today's already-completed stops, in route order. Nulls are historical rows
   *  recorded before this column existed and are skipped rather than treated as zero. */
  completedCrewSizesToday: readonly (number | null)[],
): number {
  for (let index = completedCrewSizesToday.length - 1; index >= 0; index -= 1) {
    const size = completedCrewSizesToday[index]
    if (size === null || size === undefined) continue
    // Clamped rather than trusted. This value comes from a database row, and a row written before
    // the check constraint existed could hold anything; feeding it to the stepper unclamped would
    // put the control outside its own bounds.
    if (!Number.isInteger(size)) continue
    return Math.min(CREW_SIZE_MAX, Math.max(CREW_SIZE_MIN, size))
  }
  return CREW_SIZE_MIN
}

/**
 * Validate a crew size arriving from `localStorage`.
 *
 * The draft survives an app version change and a device the crew shares, so a value read back is
 * untrusted input in the same way the preset ids are (see `parseDraft`). Returns null for anything
 * unusable, which the stepper reads as "no draft yet" and replaces with the resolved initial value —
 * degrading to the day's count rather than crashing the one screen a crew cannot work without.
 */
export function parseCrewSize(value: unknown): number | null {
  if (typeof value !== 'number') return null
  if (!Number.isInteger(value)) return null
  if (value < CREW_SIZE_MIN || value > CREW_SIZE_MAX) return null
  return value
}
