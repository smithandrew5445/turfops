import 'server-only'

import { and, asc, count, eq, inArray, isNull, min, sql, sum } from 'drizzle-orm'

import { db } from '@/db/client'
import { crews } from '@/db/schema/crews'
import { visitCrewAssists, visits } from '@/db/schema/visits'
import { can } from '@/lib/auth'
import { dbStringToMicros } from '@/lib/money'
import { formatTime, formatWeekday, parseCalendarDate } from '@/lib/datetime'
import { crewToneFor } from './properties-list'
import type {
  BoardCrew,
  BoardStop,
  BoardStopStatus,
  DayBoard,
  UnbilledQueue,
} from '@/components/office/day-board-view-model'

import type { ScopedViewer } from './viewer'
import { getRouteForDate, type RouteStop } from './todays-route'

// THE DAY BOARD — the office landing page's only read (TURF-023).
//
// WHY THIS IS A SEPARATE MODULE FROM `visits.ts`. That file assembles the CREW's day, and its
// header states the rule the whole file is built around: nothing in it may expose money, and
// `FieldDay` has no field capable of holding a price. The office board's entire reason to exist
// is the money and the account state the crew screen strips. Adding an office mode to
// `getTodayForCrew` would put a `can(role, 'financials:read')` branch inside the one module whose
// guarantee is that it never reads a money column — turning a type-level guarantee into a
// conditional, on the module the crew tablet depends on. Two callers, two view models, one row
// query underneath.
//
// THE ROW QUERY IS `getRouteForDate`, REUSED, NOT REWRITTEN. It already selects revenue only for
// a viewer holding `financials:read` (the conditional column spread — an unread column cannot
// leak, ADR-0013 § Consequences), already excludes soft-deleted rows on all three joins, and
// already orders by division then manual `route_sort_order`. A second office-wide route query
// would be a second place for those four rules to drift out of agreement.
//
// GATED ON `visit:read:all`, which office holds and crew is forbidden by a module-load invariant
// (src/lib/auth/roles.ts § CREW_FORBIDDEN_PERMISSIONS). The caller authorizes and passes the
// resolved viewer; this module never reads a session (ADR-0002).

/** Same labels the field screen uses — a service is called one thing in this business. */
const SERVICE_LABELS: Record<RouteStop['serviceType'], string> = {
  mowing: 'Mowing',
  cleanup_spring: 'Spring cleanup',
  cleanup_fall: 'Fall cleanup',
  snow: 'Snow',
  landscape: 'Landscape',
  treatment: 'Treatment',
}

/** The label a stop with no `assigned_crew` is grouped under. Never rendered as a crew name. */
const UNASSIGNED = 'Unassigned'

/**
 * `canceled` is filtered out upstream by `getRouteForDate` (its `includeCanceled` default), so
 * this narrows the row's five-member status to the four the board can draw.
 *
 * Returns null rather than throwing on the impossible fifth: a board is a read-only overview,
 * and one unexpected row should cost that row rather than the whole morning's screen.
 */
function toBoardStatus(status: RouteStop['status']): BoardStopStatus | null {
  return status === 'canceled' ? null : status
}

/**
 * A route row, at office fidelity.
 *
 * `revenueMicros` is spread CONDITIONALLY on the key's presence in the row, not on the role. The
 * row already lacks the key entirely for a viewer without `financials:read`, so re-deriving the
 * permission here would be a second opinion about the same question — and if the two ever
 * disagreed, the one that wins is the one that shipped a price. Reading the shape keeps a single
 * source of truth: the SELECT.
 */
function toBoardStop(
  stop: RouteStop,
  sequence: number,
  assistsByVisit: ReadonlyMap<string, readonly string[]>,
): BoardStop | null {
  const status = toBoardStatus(stop.status)
  if (status === null) return null

  return {
    visitId: stop.visitId,
    sequence,
    assignedCrewLabel: stop.assignedCrew,
    propertyId: stop.propertyId,
    addressLine1: stop.addressLine1,
    city: stop.city,
    customerId: stop.customerId,
    customerName: stop.customerName,
    serviceLabel: SERVICE_LABELS[stop.serviceType],
    divisionName: stop.divisionName,
    status,
    arrivalLabel: stop.arrivalAt === null ? null : formatTime(stop.arrivalAt),
    departureLabel: stop.departureAt === null ? null : formatTime(stop.departureAt),
    arrivalAtMs: stop.arrivalAt?.getTime() ?? null,
    departureAtMs: stop.departureAt?.getTime() ?? null,
    // The same predicate `deriveHold` uses on the field side (src/db/queries/visits.ts). A
    // boolean here rather than the field's `ServiceHold` object: that type carries two strings
    // of imperative crew copy ("skip it, don't unload"), which is instruction for someone
    // standing at the property. The office needs the FACT, and phrases it as a worklist.
    isOnHold: stop.customerStatus === 'suspended',
    assistingCrews: assistsByVisit.get(stop.visitId) ?? [],
    ...('revenueMicros' in stop ? { revenueMicros: stop.revenueMicros } : {}),
  }
}

/**
 * Group the day's stops by the crew booked on them, preserving route order within each crew.
 *
 * PURE, and exported, so every derivation below is testable without a connection — the per-crew
 * renumbering, the hold worklist, the unassigned bucket, and the money totals are exactly the
 * logic a board can get subtly wrong while still rendering.
 *
 * SUMS ARE `bigint`, never `number`. A revenue total assembled with `+` on Numbers is the
 * floating-point bug this codebase spent ADR-0005 avoiding, and it would appear first on the
 * largest number on the screen.
 */
export function assembleDayBoard(input: {
  date: string
  stops: readonly BoardStop[]
  laborHoursByCrew: ReadonlyMap<string, string>
  /** Hours each crew worked helping ANOTHER crew today, keyed by crew name (TURF-045). */
  assistHoursByCrew: ReadonlyMap<string, string>
  unbilled: UnbilledQueue
  canReadMoney: boolean
}): DayBoard {
  const { date, stops, laborHoursByCrew, assistHoursByCrew, unbilled, canReadMoney } = input

  const byCrew = new Map<string, BoardStop[]>()
  const unassigned: BoardStop[] = []
  // `assigned_crew` is nullable and a blank label is the same fact as none. An unassigned stop
  // gets its own bucket rather than a crew named "null" — and it must not be dropped: a stop
  // nobody is booked on is precisely the thing an owner needs to see at 6am, and it is invisible
  // on a board that only groups by crew.
  for (const stop of stops) {
    const label = crewLabelOf(stop)
    if (label === null) {
      unassigned.push(stop)
      continue
    }
    const bucket = byCrew.get(label)
    if (bucket === undefined) byCrew.set(label, [stop])
    else bucket.push(stop)
  }

  // A CREW THAT ONLY HELPED TODAY STILL GETS A COLUMN (TURF-045). Grouping by the stops alone means
  // a crew who finished early, drove over and spent the afternoon on someone else's route appears
  // NOWHERE on the board — their hours are recorded, and the one screen that reports the day's work
  // says they did none. So any crew with assist hours and no stops of its own is added with an empty
  // stop list, which the renderer already handles (it is the same shape as a crew whose day has not
  // started).
  for (const crewName of assistHoursByCrew.keys()) {
    if (!byCrew.has(crewName)) byCrew.set(crewName, [])
  }

  const crews: BoardCrew[] = [...byCrew.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, crewStops]) => {
      // RENUMBERED PER CREW. `getRouteForDate` sequences across the whole day because the field
      // screen only ever asks for one crew's rows; on a board of two crews that would show Crew
      // B opening at "stop 6". A dispatch call saying "you're on stop 3" has to mean the same
      // stop at both ends.
      const renumbered = crewStops.map((stop, index) => ({ ...stop, sequence: index + 1 }))
      const completeStops = renumbered.filter((stop) => stop.status === 'complete')

      return {
        name,
        tone: crewToneFor(name),
        stops: renumbered,
        completeCount: completeStops.length,
        // Skipped counts as settled, not remaining: a rained-out stop is a decision already
        // made, and counting it as outstanding would leave a board that never reaches zero.
        remainingCount: renumbered.filter(
          (stop) => stop.status === 'scheduled' || stop.status === 'in_progress',
        ).length,
        isWorking: renumbered.some((stop) => stop.status === 'in_progress'),
        laborHours: laborHoursByCrew.get(name) ?? null,
        assistHours: assistHoursByCrew.get(name) ?? null,
        ...(canReadMoney ? { completeRevenueMicros: sumRevenue(completeStops) } : {}),
      }
    })

  const completeStops = stops.filter((stop) => stop.status === 'complete')

  return {
    date,
    dayLabel: formatWeekday(parseCalendarDate(date)),
    crews,
    unassigned,
    totalStops: stops.length,
    completeCount: completeStops.length,
    // Held stops in route order across every crew, because the office acts on the ACCOUNT rather
    // than on one crew's day. A completed stop on a held account is deliberately still listed:
    // it means the hold landed after the work did, which is a billing decision, not a dispatch
    // one — and dropping it would make the worklist look clear when it is not.
    heldStops: stops.filter((stop) => stop.isOnHold),
    unbilled,
    ...(canReadMoney ? { completeRevenueMicros: sumRevenue(completeStops) } : {}),
  }
}

/** The crew a stop belongs to, or null when none is booked or the label is blank. */
function crewLabelOf(stop: BoardStop): string | null {
  const raw = stop.assignedCrewLabel
  if (raw === null) return null
  const trimmed = raw.trim()
  return trimmed === '' ? null : trimmed
}

/** Total revenue over stops, skipping the ones that carry none. Absent keys read as 0n. */
function sumRevenue(stops: readonly BoardStop[]): bigint {
  let total = 0n
  for (const stop of stops) {
    const revenue = stop.revenueMicros
    if (revenue === undefined || revenue === null) continue
    total += revenue
  }
  return total
}

/**
 * The day's board for one date.
 *
 * Returns an EMPTY board — not a throw, and never another role's data — for a viewer without
 * `visit:read:all`. An empty board is a real and frequent state (a Sunday, or 5am before
 * dispatch), so the page has to render it either way and a denial that produced a 500 would be
 * indistinguishable from a quiet morning.
 */
export async function getDayBoard(
  scheduledDate: string,
  viewer: ScopedViewer,
): Promise<DayBoard> {
  const canReadMoney = can(viewer.role, 'financials:read')

  const emptyUnbilled: UnbilledQueue = {
    visitCount: 0,
    oldestLabel: null,
    missingRevenueCount: 0,
    ...(canReadMoney ? { totalMicros: 0n } : {}),
  }

  if (!can(viewer.role, 'visit:read:all')) {
    return {
      date: scheduledDate,
      dayLabel: formatWeekday(parseCalendarDate(scheduledDate)),
      crews: [],
      unassigned: [],
      totalStops: 0,
      completeCount: 0,
      heldStops: [],
      unbilled: emptyUnbilled,
      ...(canReadMoney ? { completeRevenueMicros: 0n } : {}),
    }
  }

  const route = await getRouteForDate(scheduledDate, viewer)
  const visitIds = route.map((stop) => stop.visitId)

  const [assistsByVisit, laborHoursByCrew, assistHoursByCrew, unbilled] = await Promise.all([
    getAssistsByVisit(visitIds),
    getLaborHoursByCrew(scheduledDate),
    getAssistHoursByCrew(scheduledDate),
    getUnbilledQueue(canReadMoney),
  ])

  const stops = route.flatMap((stop, index) => {
    const mapped = toBoardStop(stop, index + 1, assistsByVisit)
    return mapped === null ? [] : [mapped]
  })

  return assembleDayBoard({
    date: scheduledDate,
    stops,
    laborHoursByCrew,
    assistHoursByCrew,
    unbilled,
    canReadMoney,
  })
}

/**
 * Crews who helped on each visit, beyond the one booked on it.
 *
 * A separate statement rather than a join onto the route, because a visit can have several
 * assists and joining would multiply the route rows — which on a board that counts stops would
 * silently report a helped stop twice.
 */
async function getAssistsByVisit(
  visitIds: readonly string[],
): Promise<ReadonlyMap<string, readonly string[]>> {
  // `inArray` with an empty list generates `in ()`, a Postgres syntax error. An empty day is a
  // legitimate state, so it must not be a 500.
  if (visitIds.length === 0) return new Map()

  // The name comes off the joined `crews` row rather than the denormalised label (TURF-031). The
  // two are pinned together by `visit_crew_assists_crew_fk` so they cannot differ, and reading the
  // canonical one means an assisting crew is spelled identically here and in the crew columns
  // beside it — which is the whole point of there being one place a crew is named.
  const rows = await db
    .select({ visitId: visitCrewAssists.visitId, assistingCrew: crews.name })
    .from(visitCrewAssists)
    .innerJoin(crews, eq(visitCrewAssists.crewId, crews.id))
    .where(inArray(visitCrewAssists.visitId, [...visitIds]))
    .orderBy(asc(crews.sortOrder), asc(crews.name))

  const byVisit = new Map<string, string[]>()
  for (const row of rows) {
    const bucket = byVisit.get(row.visitId)
    if (bucket === undefined) byVisit.set(row.visitId, [row.assistingCrew])
    else bucket.push(row.assistingCrew)
  }
  return byVisit
}

/**
 * Hours recorded per crew on the date's completed visits, summed IN POSTGRES.
 *
 * `numeric(6,2)` arrives as a string and is passed through as one. It is never parsed into a
 * float here: hours are what the eventual per-hour costing divides by, and a decimal summed in
 * JavaScript is the error this codebase keeps money in `bigint` to avoid. Postgres adds numerics
 * exactly.
 */
async function getLaborHoursByCrew(
  scheduledDate: string,
): Promise<ReadonlyMap<string, string>> {
  // GROUPED BY `crew_id`, NOT BY THE LABEL (TURF-031). Grouping by the string was a silent
  // double-count waiting to happen: 'Crew A' and 'Crew  A' were two groups for one crew, so a
  // season's hours split across two phantom rows and the board showed a crew half as busy as it
  // was. The name comes off the joined `crews` row, so there is exactly one group per crew
  // however the label was once typed.
  const rows = await db
    .select({ crew: crews.name, hours: sum(visits.laborHours) })
    .from(visits)
    .innerJoin(crews, eq(visits.crewId, crews.id))
    .where(
      and(
        eq(visits.scheduledDate, scheduledDate),
        eq(visits.status, 'complete'),
        isNull(visits.deletedAt),
      ),
    )
    .groupBy(crews.id, crews.name)

  const byCrew = new Map<string, string>()
  for (const row of rows) {
    if (row.crew === null || row.hours === null) continue
    const label = row.crew.trim()
    if (label === '') continue
    byCrew.set(label, row.hours)
  }
  return byCrew
}

/**
 * Hours each crew worked HELPING ANOTHER CREW on this date, summed IN POSTGRES (TURF-045).
 *
 * THE HOURS THIS RECOVERS WERE CREDITED TO NOBODY. `getLaborHoursByCrew` above groups
 * `visits.labor_hours` by the VISIT's crew, which is correct for that number and structurally unable
 * to see an assist — the assisting crew's hours live on `visit_crew_assists`, a different table with
 * a different crew id. So a crew that spent an afternoon bailing out another route showed those hours
 * nowhere, and because they inflated no one, the total was internally consistent and wrong.
 *
 * Summed by Postgres and passed through as a string, for the reason `getLaborHoursByCrew` states at
 * length: a `numeric` added in JavaScript is the floating-point error this codebase keeps money in
 * `bigint` to avoid, and hours are the denominator of every per-hour figure.
 *
 * NOT FILTERED ON VISIT STATUS, unlike the labor-hours sum, and deliberately: `recordVisitAssist`
 * refuses to write an assist on a visit that is not complete, so the status filter would be
 * redundant here — and if a visit were later moved out of `complete`, the hours the helping crew
 * worked did not stop having happened. The assist is a record of labour, not of the visit's state.
 */
async function getAssistHoursByCrew(
  scheduledDate: string,
): Promise<ReadonlyMap<string, string>> {
  const rows = await db
    .select({ crew: crews.name, hours: sum(visitCrewAssists.laborHours) })
    .from(visitCrewAssists)
    .innerJoin(visits, eq(visitCrewAssists.visitId, visits.id))
    // GROUPED BY THE ASSISTING crew_id, never the label (TURF-031) — and the name comes off the
    // joined `crews` row so it is spelled identically to the crew's own column on this board. A
    // mismatch here would put a crew's own hours and their assist hours in two different columns.
    .innerJoin(crews, eq(visitCrewAssists.crewId, crews.id))
    .where(and(eq(visits.scheduledDate, scheduledDate), isNull(visits.deletedAt)))
    .groupBy(crews.id, crews.name)

  const byCrew = new Map<string, string>()
  for (const row of rows) {
    if (row.crew === null || row.hours === null) continue
    const label = row.crew.trim()
    if (label === '') continue
    byCrew.set(label, row.hours)
  }
  return byCrew
}

/**
 * Work finished and not yet invoiced.
 *
 * The predicate is `invoice_id is null and status = 'complete'`, which `visits_invoice_idx`
 * exists for. Not scoped to the date on purpose: the point of the queue is that it is
 * everything, and the oldest entry is the number that says how far behind billing has fallen.
 *
 * `missing` is counted separately rather than treated as zero, because a total presented as
 * complete while some rows have no price is a wrong number wearing a right number's clothes.
 */
async function getUnbilledQueue(canReadMoney: boolean): Promise<UnbilledQueue> {
  const conditions = [
    isNull(visits.invoiceId),
    eq(visits.status, 'complete'),
    isNull(visits.deletedAt),
  ]

  const rows = await db
    .select({
      visitCount: count(visits.id),
      oldest: min(visits.scheduledDate),
      // `count(*) filter (where …)` — the missing-price count, in the same pass rather than a
      // second round trip for one integer.
      missing: sql<string>`count(*) filter (where ${visits.revenueMicros} is null)`,
      total: sum(visits.revenueMicros),
    })
    .from(visits)
    .where(and(...conditions))

  const row = rows[0]
  if (row === undefined) {
    return { visitCount: 0, oldestLabel: null, missingRevenueCount: 0, ...(canReadMoney ? { totalMicros: 0n } : {}) }
  }

  return {
    visitCount: Number(row.visitCount),
    oldestLabel: row.oldest === null ? null : formatDayLabel(row.oldest),
    missingRevenueCount: Number(row.missing),
    // A `sum()` over a bigint column crosses the driver as a STRING, and `dbStringToMicros` is
    // the only sanctioned way to bring it into the micros domain (docs/standards.md). Null when
    // the queue is empty, which is 0n rather than an absent key — the queue total is a real
    // figure the page needs even at zero.
    ...(canReadMoney ? { totalMicros: row.total === null ? 0n : dbStringToMicros(row.total) ?? 0n } : {}),
  }
}

/** A `date` column value as "Friday, Aug 14", through the one datetime helper. */
function formatDayLabel(isoDate: string): string {
  return formatWeekday(parseCalendarDate(isoDate))
}
