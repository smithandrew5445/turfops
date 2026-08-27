// THE ODOMETER PROMPT'S DECISIONS, AS PURE FUNCTIONS (TURF-060).
//
// Separated from the JSX for the same reason as `visit-progress.ts`: every rule below is a thing a
// crew sees at 6pm in a truck, and each is asserted without a DOM, an IndexedDB or a clock. A rule
// with a test is a rule that survives the next person editing the component.
//
// THE ONE INVARIANT THAT MATTERS MOST, stated here because it is a decision rather than a detail:
// NOTHING IN THIS FILE CAN RETURN A VALUE THAT BLOCKS ANYTHING. The prompt is a recordkeeping aid.
// A crew locked out at 6pm over a dash reading works on paper and enters everything badly from
// memory (TURF-060 § UI), so there is no "invalid, cannot proceed" state here — only "shown" and
// "not shown", and what the form prefills with.

/** A machine the crew holds, as the prompt needs it. Mirrors `AssignedMachine` from
 *  `src/db/queries/crew-equipment.ts`, minus the fields the UI does not read. */
export type PromptMachine = {
  equipmentId: string
  label: string
  today: { startMiles: number | null; endMiles: number | null } | null
  previous: { logDate: string; endMiles: number | null } | null
}

/**
 * WHETHER THE PROMPT IS ON SCREEN AT ALL.
 *
 * SHOWN AFTER ANY STOP IS CLOSED, NOT ONLY AFTER THE LAST — and the ticket argues both alternatives
 * down, so they are recorded here rather than rediscovered:
 *
 *   - Gating on "route empty" means it NEVER APPEARS on a day dispatch extends a route at 3pm. The
 *     foreman closes what they think is the last stop, sees nothing, and two more get added.
 *   - Showing it from stop 1 trains banner blindness. The foreman closes stop 1 at 9:30am, sees the
 *     odometer prompt, thinks "I'll do it at the end", and never registers it again.
 *
 * "Any stop closed" is the middle: it cannot appear before the crew has done any work, and it cannot
 * disappear because dispatch changed its mind about the route's length.
 */
export function shouldShowOdometerPrompt(input: {
  /** False until the device queue has been read. Deciding on an unread queue would be a guess. */
  isReady: boolean
  /** How many of today's stops have reached a terminal state — complete or skipped. A SKIP COUNTS:
   *  the truck drove there and back either way, and those miles are deductible. */
  closedStopCount: number
  /** The machines this crew holds. Empty is the ordinary case for a crew on foot or in a shared
   *  truck with no open assignment, and it must render nothing rather than an empty form. */
  machines: readonly PromptMachine[]
  /** True once the crew has dismissed it for this session. */
  isDismissed: boolean
}): boolean {
  if (!input.isReady) return false
  if (input.isDismissed) return false
  if (input.machines.length === 0) return false
  return input.closedStopCount > 0
}

/**
 * WHAT THE FORM OPENS WITH, for one machine.
 *
 * THE PREFILL IS THE WHOLE POINT OF KEEPING A START COLUMN. Six fresh digits typed with gloves at
 * 6pm is where transposition errors come from; "112340" already in the box, with the crew editing
 * the last two digits, is a visual diff instead of an entry. The ticket's § Notes makes this the
 * justification for the extra column.
 *
 * PRECEDENCE, and each step is a different question:
 *   1. TODAY'S OWN ROW WINS. If a reading was already entered today this is a CORRECTION, and the
 *      form must show what is stored — otherwise the crew "fixes" a number they cannot see and the
 *      upsert silently overwrites a good value with a prefilled one.
 *   2. Otherwise start prefills from the PREVIOUS reading's end. Same physical number: the dash when
 *      the truck was parked is the dash when it is started again.
 *   3. End is never prefilled. It is the number the crew is actually reading off the dash right now,
 *      and a guess in that box would be recorded as a measurement.
 */
export function odometerFormDefaults(machine: PromptMachine): {
  startMiles: string
  endMiles: string
  /** True when these values came from a row that already exists, so the UI can say "update" rather
   *  than "save" — a foreman who entered 112,340 this morning needs to know the second entry
   *  replaces the first rather than being lost. */
  isCorrection: boolean
  /** What the prefill was taken from, for the hint under the field. Null when there is nothing to
   *  explain — day one for this truck, which is an ordinary state and not an error. */
  prefilledFrom: string | null
} {
  if (machine.today !== null) {
    return {
      startMiles: machine.today.startMiles === null ? '' : String(machine.today.startMiles),
      endMiles: machine.today.endMiles === null ? '' : String(machine.today.endMiles),
      isCorrection: true,
      prefilledFrom: null,
    }
  }

  const previousEnd = machine.previous?.endMiles ?? null
  return {
    startMiles: previousEnd === null ? '' : String(previousEnd),
    endMiles: '',
    isCorrection: false,
    prefilledFrom: previousEnd === null ? null : (machine.previous?.logDate ?? null),
  }
}

/**
 * WHETHER THE SUBMIT BUTTON DOES ANYTHING YET.
 *
 * NOT "IS THE FORM VALID" — deliberately. This answers only "would submitting this write a row",
 * which is false in exactly one case: both readings blank. That mirrors
 * `equipment_daily_logs_at_least_one_reading`, whose reason is that a row with a date, a truck and
 * no number LOOKS like a kept record and would fool the gap report.
 *
 * Everything else — a start above the end, a reading below yesterday's — is left to the Server
 * Action's Zod schema, which returns a field error the crew can read. Duplicating those rules here
 * would mean two places to keep in step, and the failure mode of getting it wrong is a disabled
 * button with no explanation, which is the worst outcome on this screen.
 */
export function canSubmitOdometer(input: { startMiles: string; endMiles: string }): boolean {
  return input.startMiles.trim() !== '' || input.endMiles.trim() !== ''
}

/**
 * THE DAILY MILES THE FORM SHOWS BACK, or null when it cannot be computed from what is entered.
 *
 * Shown as confirmation rather than stored: `miles_driven` is deliberately not a column (ADR-0014),
 * because a stored derived figure is a second source of truth that can disagree with the two numbers
 * it came from. But showing it AS THE CREW TYPES is the cheapest possible error check — "58 miles"
 * looks right and "58,000 miles" does not, so a transposed digit is caught by the person who can
 * still fix it, before the office sees it next week.
 *
 * Returns null rather than a negative number. A negative day is refused by
 * `equipment_daily_logs_end_not_before_start`, and rendering "-42 miles" would be reporting a value
 * the database is about to reject as though it were a result.
 */
export function dailyMilesFrom(input: { startMiles: string; endMiles: string }): number | null {
  const start = Number(input.startMiles)
  const end = Number(input.endMiles)
  if (input.startMiles.trim() === '' || input.endMiles.trim() === '') return null
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null
  if (!Number.isInteger(start) || !Number.isInteger(end)) return null
  if (end < start) return null
  return end - start
}

/**
 * THE SOFT FLAG: does this start disagree with the last reading's end?
 *
 * A WARNING AND NEVER A REFUSAL, and this is the ticket's most emphatic UI decision. A per-row CHECK
 * cannot see another row, and a transposed digit at 8pm must not block a foreman trying to close out
 * the day. So the office gap report flags it and the operator fixes it the next morning — and here,
 * the crew is simply told, in case they can fix it now while the truck is in front of them.
 *
 * Only fires when the start is BELOW the previous end, which is the physically impossible direction
 * (an odometer does not run backwards). A start ABOVE it is ordinary and unremarkable: it means
 * unlogged miles — someone moved the truck, or a day went unrecorded — which is exactly the gap the
 * office report exists to surface, and nagging the crew about it would be nagging them about
 * somebody else's omission.
 */
export function startDisagreesWithPrevious(input: {
  startMiles: string
  previousEndMiles: number | null
}): boolean {
  if (input.previousEndMiles === null) return false
  if (input.startMiles.trim() === '') return false
  const start = Number(input.startMiles)
  if (!Number.isFinite(start)) return false
  return start < input.previousEndMiles
}
