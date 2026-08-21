import { BUSINESS_TIME_ZONE } from '@/lib/datetime'

// Date/time construction for the seed only.
//
// `scheduled_date` is a Postgres `date` and stays a plain 'YYYY-MM-DD' STRING end to end.
// `arrival_at` / `departure_at` / `completed_at` are `timestamptz` and are built from a
// business-local wall clock ("that Friday at 9:12 am in the shop's timezone") rather than from
// a UTC literal. Writing `new Date('2026-01-14T03:15:00Z')` for a 3:15am snow push would land
// it on the previous calendar day locally — the exact off-by-one docs/standards.md forbids.

/** Days added to a 'YYYY-MM-DD' calendar date, staying a calendar date. */
export function addDays(isoDate: string, days: number): string {
  const base = new Date(`${isoDate}T00:00:00Z`)
  base.setUTCDate(base.getUTCDate() + days)
  return base.toISOString().slice(0, 10)
}

/** Every `isoDate + n*7` for n in [0, count). Weekly mowing and weekly HOA service. */
export function weeklyFrom(isoDate: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => addDays(isoDate, index * 7))
}

const offsetFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: BUSINESS_TIME_ZONE,
  timeZoneName: 'longOffset',
})

/** The zone's UTC offset in minutes at a given instant. Positive east of Greenwich. */
function offsetMinutesAt(instant: Date): number {
  const part = offsetFormat.formatToParts(instant).find((p) => p.type === 'timeZoneName')
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(part?.value ?? 'GMT+00:00')
  if (!match) return 0
  const [, sign, hours = '0', minutes = '0'] = match
  const magnitude = Number(hours) * 60 + Number(minutes)
  return sign === '-' ? -magnitude : magnitude
}

/**
 * A business-local wall time on a calendar date, as a UTC instant for a `timestamptz` column.
 *
 * Two passes: guess the instant as if the wall time were UTC, read the zone's offset there,
 * then re-read the offset at the corrected instant. The second pass is what makes a 2am DST
 * boundary — which this trade works through, on snow nights — resolve correctly instead of
 * being an hour off twice a year.
 */
export function businessInstant(isoDate: string, wallTime: `${number}:${number}`): Date {
  const naive = Date.parse(`${isoDate}T${wallTime.padStart(5, '0')}:00Z`)
  const firstPass = new Date(naive - offsetMinutesAt(new Date(naive)) * 60_000)
  return new Date(naive - offsetMinutesAt(firstPass) * 60_000)
}

/** The same wall time plus a duration, so an arrival and its departure cannot drift apart. */
export function plusMinutes(instant: Date, minutes: number): Date {
  return new Date(instant.getTime() + minutes * 60_000)
}

/**
 * Labor hours as the `numeric(6,2)` DECIMAL STRING the column wants — never a float and never
 * micros. (departure - arrival) x crew size, which is the definition on visits.labor_hours.
 */
export function laborHours(spanMinutes: number, crewSize: number): string {
  const hundredths = Math.round((spanMinutes * crewSize * 100) / 60)
  return `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, '0')}`
}
