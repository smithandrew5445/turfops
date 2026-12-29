// Timestamps are stored UTC `timestamptz` and rendered in the BUSINESS timezone, through
// this file only (docs/standards.md § Money and time). Rendering in the viewer's local zone
// would put a 4am snow push on the wrong calendar day for an office user who travels, and
// would make a server-rendered route sheet disagree with the same page after hydration.
//
// Single-tenant, one metro area, so the zone is configuration rather than per-user state.
// Read without `NEXT_PUBLIC_` on purpose: this module is imported by Server Components, and
// the value must not be a client-tunable input.
export const BUSINESS_TIME_ZONE = process.env.BUSINESS_TIME_ZONE ?? 'America/Chicago'

/**
 * The business zone's generic name, without a DST suffix: "Central Time" and "CT", never
 * "CDT" — the label must not change twice a year on a screen nobody else changed.
 *
 * Shown beside the day on the board and the crew header, because a viewer in another zone
 * (a hiring manager on the demo, the owner travelling) otherwise has no way to tell the times
 * are the business's rather than their own (ADR-0010).
 */
export const BUSINESS_TIME_ZONE_NAME = zoneName('longGeneric')
export const BUSINESS_TIME_ZONE_ABBREVIATION = zoneName('shortGeneric')

function zoneName(style: 'longGeneric' | 'shortGeneric'): string {
  return (
    new Intl.DateTimeFormat('en-US', { timeZone: BUSINESS_TIME_ZONE, timeZoneName: style })
      .formatToParts(new Date())
      .find((part) => part.type === 'timeZoneName')?.value ?? BUSINESS_TIME_ZONE
  )
}

/**
 * The operation's local calendar day as 'YYYY-MM-DD', matching a Postgres `date`.
 *
 * THE ONLY correct way to answer "what day is it" in this app. Never
 * `new Date().toISOString().slice(0, 10)` — that is UTC, so from 7pm Central onward it
 * returns TOMORROW, and an office user reviewing the evening's work is shown the wrong
 * day's route. Worse at 1am during a snow event, where UTC is already the next date.
 *
 * en-CA yields ISO-ordered digits, which sort correctly. Never assembled from
 * getMonth()/getDate(), which silently use the server's timezone.
 */
export function businessLocalDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: BUSINESS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

/** The hour on the business's clock, 0 to 23, for "not in the middle of the night". */
export function businessLocalHour(now: Date = new Date()): number {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: BUSINESS_TIME_ZONE, hour: 'numeric', hourCycle: 'h23' }).format(now))
}

const dateFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: BUSINESS_TIME_ZONE,
  month: 'short',
  day: 'numeric',
  year: 'numeric',
})

const timeFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: BUSINESS_TIME_ZONE,
  hour: 'numeric',
  minute: '2-digit',
})

const weekdayFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: BUSINESS_TIME_ZONE,
  weekday: 'long',
  month: 'short',
  day: 'numeric',
})

/** "Aug 14, 2026" */
export function formatDate(value: Date): string {
  return dateFormat.format(value)
}

/** "9:12 AM", lower-cased to "9:12 am" — the trade writes it that way. */
export function formatTime(value: Date): string {
  return timeFormat.format(value).replace(' AM', 'am').replace(' PM', 'pm')
}

/** "Thursday, Aug 20" — the field header. */
export function formatWeekday(value: Date): string {
  return weekdayFormat.format(value)
}

/**
 * "Aug 14, 2026 · 9:12–9:58am" — a completed visit's arrival/departure span, collapsed to
 * one meridiem when both ends share it, because that is how a foreman writes it on paper.
 */
export function formatDateWithSpan(date: Date, from: Date | null, to: Date | null): string {
  if (!from) return formatDate(date)
  const start = formatTime(from)
  if (!to) return `${formatDate(date)} · ${start}`
  const end = formatTime(to)
  const startMeridiem = start.slice(-2)
  const compactStart = end.endsWith(startMeridiem) ? start.slice(0, -2) : start
  return `${formatDate(date)} · ${compactStart}–${end}`
}

/**
 * Minutes as "45 min" / "1 hr 20 min". Durations are never shown as a decimal like
 * "1.33 hrs" on a crew screen — nobody reads a route sheet in decimal hours.
 */
export function formatMinutes(totalMinutes: number): string {
  const rounded = Math.round(totalMinutes)
  if (rounded < 60) return `${rounded} min`
  const hours = Math.floor(rounded / 60)
  const minutes = rounded % 60
  return minutes === 0 ? `${hours} hr` : `${hours} hr ${minutes} min`
}

/** A `date` column value ("2026-08-14") parsed as a calendar day, not an instant. */
export function parseCalendarDate(isoDate: string): Date {
  // Noon UTC, deliberately: midnight would fall on the previous day once shifted into any
  // western business timezone, which is the classic off-by-one on a route sheet.
  return new Date(`${isoDate}T12:00:00Z`)
}
