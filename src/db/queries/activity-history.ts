import { ACTIVITY_THREAD_LIMIT } from './property-activity'

/**
 * Which slice of a property's activity thread to show (TURF-066).
 *
 * `recent` is the default page. `all` is what "Load earlier activity" asks for, and it is BOUNDED
 * rather than unlimited: the thread is a nested read (visits, photos, status events), so an
 * unbounded "all" is a slow screen waiting for a long-tenured account. 200 is about four seasons
 * of weekly mowing, which covers every account the business has ever had.
 */
export type ActivityHistory = 'recent' | 'all'

export const ACTIVITY_THREAD_FULL_LIMIT = 200

/**
 * `?history=` parsed as a CLOSED SET. Exactly `'all'` (or the first of a repeated param) selects
 * the full history; anything else, including a hostile value, is the default. The value is never
 * interpolated into a query — it only picks one of two constants.
 */
export function parseActivityHistory(
  searchParams: Record<string, string | string[] | undefined> = {},
): ActivityHistory {
  const raw = searchParams.history
  const value = Array.isArray(raw) ? raw[0] : raw
  return value === 'all' ? 'all' : 'recent'
}

export function activityLimitFor(history: ActivityHistory): number {
  return history === 'all' ? ACTIVITY_THREAD_FULL_LIMIT : ACTIVITY_THREAD_LIMIT
}
