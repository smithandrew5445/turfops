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

/**
 * WHETHER A DATE FALLS IN THE TWIN CITIES SNOW SEASON, as the demo models it: Nov 15 – Mar 31.
 *
 * The seed is clock-derived and the demo resets nightly all year, so "today's route" has to be work a
 * Minnesota crew actually does on the day someone opens the app. Before this, every seed date got a
 * mowing route, so a December visitor saw crews mowing frozen lawns, and the snow features (depth,
 * salt, the no-salt warning, the pile restriction) were invisible on the crew screen all winter.
 *
 * The window is a modelling choice, not a forecast: real plowing starts with the first storm. Mid-
 * November is when a Twin Cities operation has the blades on and mowing is done; April is when the
 * plows come off. In snow season the demo is a plow night every day, which is the least-wrong option:
 * a winter route with no snow on it would hide the same features the mowing route did.
 */
export function isSnowSeason(isoDate: string): boolean {
  const month = Number(isoDate.slice(5, 7))
  const day = Number(isoDate.slice(8, 10))
  return month === 12 || month <= 3 || (month === 11 && day >= 15)
}

/**
 * WHERE THE WEEKLY MOWING HISTORY ENDS for a seed run on `isoDate`.
 *
 * In the growing season, on the day itself, so the longest-running account has a mow on today's route.
 * In snow season, Oct 31 of the season just finished, so the history (and everything derived from it:
 * the rain-out, its makeup, the right-sizing swap) reads as last year's mowing instead of mows
 * running into January.
 */
export function mowCadenceEndFor(isoDate: string): string {
  if (!isSnowSeason(isoDate)) return isoDate
  const year = Number(isoDate.slice(0, 4))
  const month = Number(isoDate.slice(5, 7))
  return `${month >= 11 ? year : year - 1}-10-31`
}
