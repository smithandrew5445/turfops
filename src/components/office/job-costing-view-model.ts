// THE PROP SHAPE AND THE HONESTY RULES FOR THE JOB-COSTING REPORT (Slice 6, increment 1).
//
// Declared component-side and imported BY the query, for the same reason `equipment-list-view-model.ts`
// is: components may not import from `@/db/*` (eslint.config.mjs, ADR-0001), so the shared contract
// lives on this side of that line.
//
// WHY THIS SCREEN EXISTS. CLAUDE.md § Job costing is the spine says equipment right-sizing, revenue per
// worker-hour, drive-time analysis and four other features "are all the same feature: one record of who
// did what job, on what equipment, from when to when, for how much revenue". Four slices captured that
// record. Nothing has ever read it back. This is the payoff.
//
// WHAT THIS FILE IS MOSTLY ABOUT IS REFUSING TO OVERCLAIM. Slice 6 is the easiest place in the project
// to build an impressive-looking dashboard that launders guesses into authority, which is exactly what
// ADR-0014 forbids. So every number here carries the thing that qualifies it: its sample size, and in
// the crew figure's case, a caveat that it measures job mix as much as pace.

/**
 * The minimum completed visits before a rate is shown rather than suppressed.
 *
 * FIVE, and it is a judgement rather than a statistic. At n=1 a rate is one good day or one bad day;
 * at n=5 a weekly-mown property has a month behind it. The demo's real numbers sit either well above
 * (21 mows on the 52" Toro) or well below (most individual properties have 1-3), so the threshold
 * separates the signal from the noise almost cleanly on live data.
 *
 * A SUPPRESSED ROW IS STILL LISTED, with its count and no rate. Hiding it entirely would make the
 * report look like the fleet is smaller than it is — and "we do not have enough data on this yet" is
 * itself a useful answer for an owner deciding where to look.
 */
export const MIN_SAMPLE_FOR_RATE = 5

/**
 * EQUIPMENT RIGHT-SIZING — hours per 1,000 sq ft, per machine, per crew.
 *
 * THE HEADLINE NUMBER, and it is the headline because it is the DEFENSIBLE one. Comparing one crew
 * across two machines controls for job mix by construction: the same people, the same route, the same
 * properties, a different deck. That is the confound the roadmap warns about in the crew figure
 * (roadmap.md § "Two cautions on the per-worker metric") and this comparison does not have it.
 *
 * NO COST PER MACHINE-HOUR, EVER. ADR-0014: `hourly_ownership_cost_micros` was dropped before
 * migration 0002 was applied anywhere, because hours are never measured in this operation and a figure
 * built from guessed inputs, stored as an exact integer, launders a guess into an authority. This ships
 * on the SPEED number alone. Do not add a dollar column here.
 */
export type MachineRate = {
  equipmentId: string
  /** `equipment.name` — "52\" Toro". */
  label: string
  /** Null for a machine with no deck (a truck, a skid steer). The deck is the whole point of the
   *  comparison for mowers, so it is surfaced rather than left implicit in the name. */
  deckWidthInches: number | null
  crewName: string
  /** Completed mowing visits behind the figure. */
  visits: number
  /** Total worker-hours across those visits. */
  laborHours: number
  /** Total turf area mown, in thousands of sq ft — the denominator. */
  thousandSqFt: number
  /**
   * Hours per 1,000 sq ft, or NULL when `visits < MIN_SAMPLE_FOR_RATE`.
   *
   * Null rather than a number-with-an-asterisk: a rate that renders is a rate that gets quoted, and
   * the point of the threshold is that this one should not be.
   */
  hoursPer1000SqFt: number | null
}

/**
 * REVENUE PER WORKER-HOUR, per crew.
 *
 * SECOND, not first, and labelled "by assignment" wherever it renders. roadmap.md is explicit that
 * this measures job mix as much as worker performance: "an 8-hour day at $40/hr versus a 5-hour day at
 * $100/hr may reflect WHICH ROUTE each worker was assigned, not their efficiency."
 *
 * OFFICE-ONLY, NEVER CREW-VISIBLE. CLAUDE.md states this twice and roadmap.md § Two cautions states it
 * again. It is not a UI preference: per-worker profitability shown to workers without accounting for
 * job mix is corrosive in a two-crew operation, and the permission gate is `financials:read`, which is
 * on `CREW_FORBIDDEN_PERMISSIONS` by a module-load invariant.
 */
export type CrewRate = {
  crewName: string
  visits: number
  /**
   * Worker-hours on the crew's OWN visits — `visits.labor_hours`, which the
   * `visits_labor_hours_reconcile` constraint pins to `elapsed × crew_size`. Verified against live
   * rows: for all three assisted visits, `labor_hours` is EXACTLY `elapsed × crew_size`, so it covers
   * the primary crew only and an assisting crew's time is genuinely additional.
   */
  ownHours: number
  /**
   * Hours this crew gave to ANOTHER crew's visit, from `visit_crew_assists`.
   *
   * ADDED TO THE DENOMINATOR, and getting this wrong was a real error caught in review. My first
   * by-hand query ignored assists entirely and reported Crew A at $56.48/hr; the correct figure is
   * $53.68, because Crew A worked 4.75 hours on Crew B's visits that were credited to nobody. The
   * schema says so explicitly (`visit_crew_assists.labor_hours`): "When present it counts AGAINST the
   * assisting crew's revenue-per-hour and reduces the labor cost attributed to the primary crew."
   *
   * The subtraction half is deliberately NOT applied — see `assistHoursReceived`.
   */
  assistHoursGiven: number
  /**
   * Hours this crew RECEIVED from another crew on its own visits.
   *
   * REPORTED BUT NOT SUBTRACTED, and the asymmetry is deliberate rather than an oversight.
   * `visits.labor_hours` is `elapsed × crew_size` for the crew that was dispatched; the assisting
   * crew's hours were never in that figure, so there is nothing to take out. Subtracting them would
   * credit Crew B with revenue earned over fewer hours than its own people actually worked.
   *
   * It is surfaced so the office can see that a crew's number was helped along — which is the thing
   * the cross-crew rule in CLAUDE.md exists to make visible.
   */
  assistHoursReceived: number
  /** Revenue on the crew's own completed visits, in dollars. */
  revenue: number
  /**
   * `revenue / (ownHours + assistHoursGiven)`, or null below the sample threshold.
   *
   * The denominator is every hour this crew's people worked, wherever they worked it.
   */
  revenuePerHour: number | null
  /**
   * How many assists this crew gave with NO hours recorded.
   *
   * The column is nullable on purpose — "sometimes the office only knows that Crew 1 helped, not for
   * how long, and recording the help without the hours is still worth more than recording nothing".
   * One of the demo's three assists is exactly this. So the denominator is a LOWER BOUND on hours
   * worked, which means `revenuePerHour` is an UPPER BOUND on the rate. Surfaced rather than buried,
   * because a figure whose direction of error is known is worth more than one presented as exact.
   */
  unquantifiedAssists: number
}

export type JobCostingReport = {
  machines: readonly MachineRate[]
  crews: readonly CrewRate[]
  /** Completed visits carrying both revenue and labor hours — the population every figure is drawn
   *  from, stated so a reader can judge the whole report at a glance rather than per row. */
  costableVisits: number
  /** Completed visits MISSING one of those, so the gap is visible instead of silently excluded. */
  incompleteVisits: number
}

/**
 * A rate, or null when the sample is too small to quote one.
 *
 * The one place the threshold is applied, so a future second report cannot disagree with this one
 * about what counts as enough data.
 */
export function rateOrSuppressed(
  numerator: number,
  denominator: number,
  sampleSize: number,
): number | null {
  if (sampleSize < MIN_SAMPLE_FOR_RATE) return null
  // Zero hours with recorded revenue is a data error, not an infinite rate. Refusing to divide is the
  // honest response — `Infinity` would sort to the top of any ranked list.
  if (denominator <= 0) return null
  return numerator / denominator
}

/**
 * The two machines a crew used most, paired for a before/after comparison.
 *
 * WHY A PAIR RATHER THAN A RANKED LIST. "0.168 versus 0.200" answers the owner's actual question — was
 * the bigger deck worth it — while a five-row table of every machine invites comparing a mower to a
 * skid steer. Returns null unless the crew has at least two machines with quotable rates, because a
 * comparison with one side missing is not a comparison.
 *
 * Both sides must already have passed `MIN_SAMPLE_FOR_RATE`; this does not re-check, it selects.
 */
export function fastestAndSlowest(
  rates: readonly MachineRate[],
): { faster: MachineRate; slower: MachineRate; percentDifference: number } | null {
  const quotable = rates.filter((rate) => rate.hoursPer1000SqFt !== null)
  if (quotable.length < 2) return null

  const sorted = [...quotable].sort(
    (a, b) => (a.hoursPer1000SqFt ?? 0) - (b.hoursPer1000SqFt ?? 0),
  )
  const faster = sorted[0]
  const slower = sorted[sorted.length - 1]
  if (faster === undefined || slower === undefined) return null

  const fast = faster.hoursPer1000SqFt ?? 0
  const slow = slower.hoursPer1000SqFt ?? 0
  if (fast <= 0) return null

  // Expressed against the FASTER machine, which is the direction the question is asked in: "how much
  // longer does the small deck take", not "how much time does the big one save".
  return { faster, slower, percentDifference: ((slow - fast) / fast) * 100 }
}
