// WHO WAS AT A STOP (TURF-069): the rules, kept apart from the control so they can be tested.

/** Matches `whoWasHere` in visits.schema.ts. completion-payload.test.ts keeps the two in step, because a
 *  longer value here would be refused there and take the crew's times down with it. */
export const WHO_WAS_HERE_MAX = 300

/**
 * How recently a crew must have left its previous stop for the names to carry to the next one.
 *
 * Hours, not the calendar date, because a snow night runs through midnight. Four covers a long drive or
 * a break, and is short enough that an evening's names do not turn up on the next morning's route.
 */
export const SAME_SHIFT_HOURS = 4

/**
 * The text to show and to send. A null draft means the crew has not touched the box, so the previous
 * stop's names stand. An EMPTY draft means they cleared it, and must not bring those names back.
 */
export function resolveWhoWasHere(draft: string | null, carried: string | null): string {
  return draft ?? carried ?? ''
}

/** Validate a value from localStorage. Cut to length, never refused: see `WHO_WAS_HERE_MAX`. */
export function parseWhoWasHere(value: unknown): string | null {
  return typeof value === 'string' ? value.slice(0, WHO_WAS_HERE_MAX) : null
}
