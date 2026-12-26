// The crew's day, assembled for the field screen that renders it.
//
// WHY THIS FILE EXISTS
// `todays-route.ts` returns database rows. `src/components/field/field-view-model.ts` wants
// a view model: sequence labels, drive-time context between consecutive stops, a geo: URI
// for the native maps handoff, and a scope checklist. That mapping is presentation work and
// does not belong in the row query; duplicating it per page would be worse.
//
// This module is the ONLY thing the field page calls.
//
// NOTHING IN THIS FILE MAY EXPOSE MONEY. `FieldDay` has no field capable of holding a price,
// which is the type-level half of that guarantee; the other half is that we never read one.

import 'server-only'

import { assertNoRestrictedFields } from '@/lib/auth'

import type { ScopedViewer } from './viewer'
import {
  businessLocalDate,
  formatDate,
  formatMinutes,
  formatTime,
  formatWeekday,
  parseCalendarDate,
} from '@/lib/datetime'
import type { FileStore } from '@/adapters/storage/types'
import type {
  CurrentVisit,
  FieldDay,
  FieldDivision,
  LastVisitContext,
  RouteStop as FieldRouteStop,
  ScopeItem,
  ServiceHold,
} from '@/components/field/field-view-model'
import type { StandingCrewNote, ServiceType, VisitStatus } from '@/components/office/property-view-model'
import { noPileNoteBody, noSaltNoteBody } from '@/components/office/property-view-model'

import { resolveInitialCrewSize } from '@/components/field/crew-size'
import { getPreviousStopNames, getRouteForDate, type RouteStop } from './todays-route'

const PHOTO_URL_TTL_SECONDS = 60 * 15

/** Average truck speed between stops, mph. Used only to phrase drive time, never to bill. */
const ROUTE_SPEED_MPH = 25

const SERVICE_LABELS: Record<RouteStop['serviceType'], string> = {
  mowing: 'Mowing',
  cleanup_spring: 'Spring cleanup',
  cleanup_fall: 'Fall cleanup',
  snow: 'Snow',
  landscape: 'Landscape',
  treatment: 'Treatment',
}

/**
 * Division name → the field scheme's colour key. Unknown divisions fall back to lawncare.
 *
 * Matched on stems, not whole words: division names are user-editable, and "Landscaping" — the
 * likelier thing an owner types than "Landscape" — does not contain the string "landscape".
 * A mismatch here silently paints a whole division the wrong colour on the crew screen.
 */
function toFieldDivision(divisionName: string): FieldDivision {
  const key = divisionName.trim().toLowerCase()
  if (key.includes('snow')) return 'snow'
  if (key.includes('landscap')) return 'landscape'
  if (key.includes('treat') || key.includes('fert')) return 'treatment'
  return 'lawncare'
}

/**
 * Great-circle distance in miles between two stored coordinate pairs.
 *
 * Coordinates arrive as strings from `numeric(9,6)` and are parsed only here, at the point of
 * a distance calculation that is inherently approximate. They are never round-tripped through
 * a float back into storage.
 */
function milesBetween(
  aLat: string | null,
  aLon: string | null,
  bLat: string | null,
  bLon: string | null,
): number | null {
  // All four accepted as nullable and checked HERE, rather than guarded at the call site. A
  // partially-geocoded row (latitude stored, longitude null) is reachable, and the previous
  // version checked only latitude before asserting longitude non-null with `!` — Number(null)
  // is 0, so a missing longitude produced a confident "10454 min drive" on the crew screen.
  if (aLat === null || aLon === null || bLat === null || bLon === null) return null

  const lat1 = Number(aLat)
  const lon1 = Number(aLon)
  const lat2 = Number(bLat)
  const lon2 = Number(bLon)
  if (![lat1, lon1, lat2, lon2].every(Number.isFinite)) return null

  const toRad = (d: number) => (d * Math.PI) / 180
  const earthRadiusMiles = 3958.8
  const dLat = toRad(lat2 - lat1)
  const dLon = toRad(lon2 - lon1)
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2
  return 2 * earthRadiusMiles * Math.asin(Math.sqrt(h))
}

/**
 * The context line under a route stop.
 *
 * CORRECTION 1 (docs/domain-rules.md): drive time is legitimate here and ONLY here. It is a
 * function of THIS stop and the one before it in the current sequence — reorder the route and
 * it changes, which is exactly why it is not a property attribute. A completed stop shows its
 * finish time instead, because drive time to somewhere you have already been is noise.
 */
function deriveContextLabel(stop: RouteStop, previous: RouteStop | undefined): string | null {
  if (stop.status === 'complete' && stop.completedAt !== null) {
    return formatTime(stop.completedAt)
  }
  if (stop.status === 'in_progress' && stop.arrivalAt !== null) {
    return `Started ${formatTime(stop.arrivalAt)}`
  }
  if (!previous) return null

  const miles = milesBetween(
    previous.latitude,
    previous.longitude,
    stop.latitude,
    stop.longitude,
  )
  if (miles === null) return null

  const minutes = Math.max(1, Math.round((miles / ROUTE_SPEED_MPH) * 60))
  // Under two minutes reads as "next door", which is what a crew actually cares about on a
  // dense street — two houses on the same road should not say "1 min drive".
  return minutes <= 2 ? 'Next door' : `${minutes} min drive`
}

function deriveSkipLabel(stop: RouteStop): string | null {
  if (stop.status !== 'skipped') return null
  return 'Skipped'
}

/**
 * THE SERVICE HOLD, and the one place its copy exists (roadmap Slice 2, domain-rules § 5).
 *
 * ---------------------------------------------------------------------------------------------
 * HOW HARD IS "HARD BLOCK"? IT BLOCKS *STARTING*, AND NOTHING ELSE.
 *
 * The decision, and the reasoning, because both directions are defensible and the wrong one is
 * expensive:
 *
 *   - It CANNOT be a warning only. A banner a crew can tap past is a banner a crew taps past at
 *     4am on stop nine, and the whole point of the ticket is "prevents unpaid work". If Start is
 *     still one tap away, the feature has bought a decoration.
 *
 *   - It CANNOT block the write path. Consider the crew already standing in the driveway with the
 *     mower off the trailer — or worse, halfway through the lawn when the hold lands. Refusing to
 *     let them record work they have ALREADY DONE destroys the only record of it. That record is
 *     both the liability documentation (arrival/departure timestamps, photos) and the job-costing
 *     row this whole system is built around (CLAUDE.md § Job costing is the spine). Unbilled work
 *     that is RECORDED can be invoiced or written off by the office later; unbilled work that was
 *     never recorded is gone, and the crew is stranded with an unclosable stop — precisely the
 *     trap `in_progress → skipped` was added to prevent.
 *
 * So: the block sits on the ONE transition that creates new unpaid work — `scheduled → started`
 * — and every exit stays open. Start is replaced (not merely disabled) by a Skip control on a
 * held stop; a held stop that is already `in_progress` or `complete` completes and closes exactly
 * as it always did, with the hold shown as context rather than as a gate. The crew is never able
 * to BEGIN unpaid work and never unable to FINISH recording work they did.
 * ---------------------------------------------------------------------------------------------
 *
 * `inactive` IS NOT A HOLD. A closed account with a visit on today's route is a scheduling
 * mistake for the office, not a payment dispute for a crew to adjudicate in a driveway — and
 * treating it as a hold would train crews to read the block as "the office made an error", which
 * is exactly the reading that gets a real suspension worked through.
 *
 * NO AMOUNT, NO BALANCE, NO TERMS. Both strings below are literals; nothing here is interpolated
 * from a customer record, so there is no seam for "owes $840" to arrive through. The crew's
 * question is "do I work this?", and the answer is a yes/no, not a figure. `assertNoRestrictedFields`
 * runs on the assembled day regardless (see the tripwire at the bottom of this file).
 */
function deriveHold(stop: RouteStop): ServiceHold | null {
  if (stop.customerStatus !== 'suspended') return null

  // Copy varies with what the crew can still legitimately do, because one sentence cannot serve
  // both cases: "leave and go to the next stop" is wrong advice for someone mid-mow.
  const isUnderway = stop.status === 'in_progress' || stop.status === 'complete'

  return {
    reason: 'suspended',
    headline: isUnderway ? 'Account on hold — do not return' : 'Do not work — account on hold',
    instruction: isUnderway
      ? 'Finish up and close this stop out so your times are recorded, then tell the office. Don’t come back to this address until they clear it.'
      : 'The office put this account on hold. Skip it and move on — don’t unload. Radio the office if they told you otherwise.',
  }
}

/**
 * WHICH SERVICE TYPES EACH FLAG IS RELEVANT TO (TURF-028 (b), domain-rules § 6.5).
 *
 * `null` means every service type. Otherwise the flag is shown only on the listed ones.
 *
 * A `no_salt` flag on a July mow is noise, and **noise is how the amber panel stops being read by
 * October** — `green-thumb`'s judgement is that banner blindness, not the absence of a gate, is the
 * real threat to these flags. Salt goes down on a snow visit and nowhere else, so that is the one
 * flag with a scope.
 *
 * The other two are deliberately unscoped. A gate is locked whatever you came to do, and the dog is
 * there in January. Ground wasps are seasonal, but the animal note is free text that cannot be safely
 * decomposed — § 6 rules against narrowing it to a species picker, precisely because the customer's
 * own dog is not the only animal.
 *
 * ALLOWLIST-SHAPED ON PURPOSE, rather than a list of types to hide on. This filter HIDES A LIABILITY
 * FLAG, which is the opposite direction from everything else in TURF-028, so its failure mode has to
 * be the safe one: adding a seventh service type later shows the new type nothing until someone
 * decides, instead of silently showing it everything.
 *
 * NOT scoped by season, which § 6.5 offers as "and/or". A date range is a second thing to get wrong,
 * and `snow` already carries the seasonality implicitly — a snow visit in July is a data-entry
 * problem, not a case to design for.
 */
const FLAG_SERVICE_SCOPE: Record<
  NonNullable<StandingCrewNote['flag']>,
  readonly RouteStop['serviceType'][] | null
> = {
  access_code: null,
  animal_warning: null,
  no_salt: ['snow'],
  // Snow only, for the reason no-salt is: a pile restriction on a July mow is noise, and noise is
  // how the amber panel stops being read by the night it matters (TURF-037).
  no_pile: ['snow'],
}

function isFlagRelevant(
  flag: NonNullable<StandingCrewNote['flag']>,
  serviceType: RouteStop['serviceType'],
): boolean {
  const scope = FLAG_SERVICE_SCOPE[flag]
  return scope === null || scope.includes(serviceType)
}

/**
 * WHEN THE STANDING NOTES LAST CHANGED, stated separately from the route's freshness
 * (TURF-028 (e), domain-rules § 6.4).
 *
 * The route is volatile; the notes change on the order of MONTHS. TURF-027's `CachedRouteNotice`
 * reports the age of the whole document, which is right for the route and misleading for the notes:
 * a gate code correct since March reads as alarmingly old under one blended figure, and a crew who
 * learns the freshness label overstates staleness is a crew who ignores it the once it matters.
 *
 * `updated_at` on the PROPERTY, not the fetch time — the driver's real question is "is this the code
 * from before or after the change dispatch mentioned", which is about when the record changed and not
 * about when this tablet last spoke to the server.
 *
 * Null when there is nothing to date: a timestamp under an empty panel is noise, and a property that
 * has never needed a note is the normal case, not a stale one.
 *
 * DELIBERATELY NOT A GATE. Item (e)'s stale half is explicit that Start stays fully available and the
 * button is not degraded — this label is the entire intervention.
 */
function deriveCrewNotesUpdatedLabel(stop: RouteStop): string | null {
  if (deriveCrewNotes(stop).length === 0) return null
  return formatDate(stop.propertyUpdatedAt)
}

/**
 * The three flag columns exist so a gate code or a no-salt rule is never buried in prose.
 *
 * Flags are filtered to the service type here and NOT on the office property record, which shows all
 * three unconditionally. That asymmetry is deliberate: a property has no service type, and the office
 * is doing agreement-time planning that needs the whole picture, where the crew is standing in one
 * driveway doing one job.
 */
function deriveCrewNotes(stop: RouteStop): readonly StandingCrewNote[] {
  const notes: StandingCrewNote[] = []

  if (stop.requiresAccessCode) {
    notes.push({
      id: 'flag-access-code',
      body: stop.gateDetails ?? 'Access code required — see gate details.',
      flag: 'access_code',
    })
  }
  if (stop.hasAnimalWarning) {
    notes.push({
      id: 'flag-animal',
      body: 'Animal on property. Confirm secured before opening any gate.',
      flag: 'animal_warning',
    })
  }
  if (stop.isNoSalt) {
    notes.push({
      id: 'flag-no-salt',
      body: noSaltNoteBody(stop.noSaltAlternative),
      flag: 'no_salt',
    })
  }
  if (stop.snowPileRestrictions !== null && stop.snowPileRestrictions.trim() !== '') {
    notes.push({
      id: 'flag-no-pile',
      body: noPileNoteBody(stop.snowPileRestrictions),
      flag: 'no_pile',
    })
  }
  for (const [key, body] of [
    ['notes', stop.crewNotes],
    ['parking', stop.parkingNotes],
  ] as const) {
    if (body && body.trim() !== '') {
      notes.push({ id: `note-${key}`, body: body.trim(), flag: null })
    }
  }

  // Scoped ONCE, here, rather than inside each `if` above. A fourth flag — TURF-037's where-snow-
  // may-not-be-piled is already specified — cannot then be added without passing through the scope
  // decision, whereas a per-push check is a step someone forgets and nothing catches.
  //
  // Free-text notes (`flag: null`) are never filtered. They are the paper in the truck, the operator
  // wrote them for this property, and we do not know which service type they were meant for.
  return notes.filter((note) => note.flag === null || isFlagRelevant(note.flag, stop.serviceType))
}

/**
 * The work to tick off at this stop.
 *
 * Slice 1 derives this from the service type: structured, per-agreement scope arrives with
 * agreements. Presets rather than free text, because typing with wet gloves does not happen
 * (field-scout).
 */
function deriveScope(stop: RouteStop): readonly ScopeItem[] {
  const area =
    stop.estimatedServiceMinutes === null ? null : formatMinutes(stop.estimatedServiceMinutes)

  switch (stop.serviceType) {
    case 'mowing':
      return [
        { id: 'mow', label: 'Mow', qualifier: area, isDone: false },
        { id: 'trim', label: 'Trim & edge walks', qualifier: null, isDone: false },
        { id: 'blow', label: 'Blow hardscape', qualifier: null, isDone: false },
      ]
    case 'snow':
      return [
        { id: 'drive', label: 'Clear driveway', qualifier: null, isDone: false },
        { id: 'walk', label: 'Clear walks', qualifier: null, isDone: false },
        // Deliberately phrased as a decision, not a default: this property may be no-salt,
        // and the standing note above says so in the same view.
        { id: 'material', label: 'Apply material (if permitted)', qualifier: null, isDone: false },
      ]
    case 'cleanup_spring':
    case 'cleanup_fall':
      return [
        { id: 'beds', label: 'Clear beds', qualifier: null, isDone: false },
        { id: 'leaves', label: 'Remove leaves & debris', qualifier: null, isDone: false },
        { id: 'haul', label: 'Haul away', qualifier: null, isDone: false },
      ]
    default:
      return [{ id: 'work', label: SERVICE_LABELS[stop.serviceType], qualifier: area, isDone: false }]
  }
}

/**
 * A geo: URI, so the tap opens whatever maps app the crew's device actually uses.
 *
 * Built from cached coordinates when present, falling back to the address — a property whose
 * geocode has not run yet must still be navigable.
 */
function deriveNavigationHref(stop: RouteStop): string {
  if (stop.latitude !== null && stop.longitude !== null) {
    const label = encodeURIComponent(stop.addressLine1)
    return `geo:${stop.latitude},${stop.longitude}?q=${stop.latitude},${stop.longitude}(${label})`
  }
  const query = encodeURIComponent(
    `${stop.addressLine1}, ${stop.city}, ${stop.state} ${stop.postalCode}`,
  )
  return `geo:0,0?q=${query}`
}

async function deriveLastVisit(
  stop: RouteStop,
  fileStore: FileStore | undefined,
): Promise<LastVisitContext | null> {
  // The previous visit's note and photos are what make "the sprinkler head I flagged last
  // week" actionable while standing next to it. Sourcing that needs a per-property lookback
  // the route query does not perform.
  // TODO(TURF-007): read the most recent completed visit for stop.propertyId and presign its
  // photos via fileStore. Returning null renders no panel, which is correct until then.
  void stop
  void fileStore
  return null
}

/**
 * Pace against the day's estimates.
 *
 * Pace, never productivity: this compares elapsed clock time to estimated service time so a
 * foreman knows whether the day will finish. Per-worker profitability is office-only and
 * never appears on a crew screen (CLAUDE.md).
 */
function derivePace(stops: readonly RouteStop[]): { paceLabel: string | null; isAheadOfPace: boolean } {
  const done = stops.filter(
    (s) => s.status === 'complete' && s.arrivalAt !== null && s.departureAt !== null,
  )
  if (done.length === 0) return { paceLabel: null, isAheadOfPace: true }

  let estimated = 0
  let actual = 0
  for (const stop of done) {
    if (stop.estimatedServiceMinutes === null) continue
    estimated += stop.estimatedServiceMinutes
    actual += (stop.departureAt!.getTime() - stop.arrivalAt!.getTime()) / 60_000
  }
  if (estimated === 0) return { paceLabel: null, isAheadOfPace: true }

  const deltaMinutes = Math.round(estimated - actual)
  if (Math.abs(deltaMinutes) < 5) return { paceLabel: 'On pace', isAheadOfPace: true }

  return {
    paceLabel: deltaMinutes > 0 ? `+${deltaMinutes} min` : `${deltaMinutes} min`,
    isAheadOfPace: deltaMinutes > 0,
  }
}

const NOTE_PRESETS = [
  { id: 'extra-trimming', label: 'Extra trimming' },
  { id: 'turf-issue', label: 'Turf issue' },
  { id: 'irrigation-issue', label: 'Irrigation issue' },
  { id: 'debris-hauled', label: 'Debris hauled' },
  { id: 'pet-waste', label: 'Pet waste' },
  { id: 'gate-issue', label: 'Gate issue' },
] as const

/**
 * A plow stop's notes (TURF-014). "Extra trimming" on a 4am push is a button nobody can use, and a
 * list of wrong answers teaches a crew the list is not for them. Ids are stable kebab-case because
 * they are stored as text (TURF-025). From `green-thumb`, 2026-10-02.
 */
const SNOW_NOTE_PRESETS = [
  { id: 'vehicle-in-way', label: 'Car in the way' },
  { id: 'ice-on-walk', label: 'Ice on walks' },
  { id: 'drift-or-refreeze', label: 'Drifting / refreeze' },
  { id: 'pile-space-limited', label: 'Nowhere to pile' },
  { id: 'property-damage', label: 'Damage (curb, edge, lawn)' },
  { id: 'gate-issue', label: 'Gate issue' },
] as const

const TREATMENT_NOTE_PRESETS = [
  { id: 'turf-issue', label: 'Turf issue' },
  { id: 'watered-in', label: 'Product applied, watered in' },
  { id: 'weed-or-grub-activity', label: 'Weed / grub activity' },
  { id: 'people-or-pets-on-lawn', label: 'Pets or people on lawn' },
  { id: 'gate-issue', label: 'Gate issue' },
] as const

/** The note presets for the stop in front of the crew, by what kind of work it is. */
export function notePresetsFor(
  serviceType: string | undefined,
): readonly { id: string; label: string }[] {
  if (serviceType === 'snow') return SNOW_NOTE_PRESETS
  if (serviceType === 'treatment') return TREATMENT_NOTE_PRESETS
  return NOTE_PRESETS
}

export type GetTodayForCrewDeps = {
  /** Optional: without object storage the last-visit photos are omitted, not fatal. */
  fileStore?: FileStore
}

/**
 * The crew's day for the field screen.
 *
 * The date comes from the viewer's resolved scope, never from a client parameter — a crew
 * tablet supplying its own date could ask for a different day's route.
 */
export async function getTodayForCrew(
  viewer: ScopedViewer,
  deps: GetTodayForCrewDeps = {},
): Promise<FieldDay> {
  // businessLocalDate, NOT toISOString().slice(0,10): the latter is UTC, so from 7pm Central
  // onward an office user reviewing the evening's work would be shown TOMORROW's route with
  // today's completed stops missing.
  const localDate =
    viewer.scope.kind === 'assigned_today' ? viewer.scope.localDate : businessLocalDate()

  const stops = await getRouteForDate(localDate, viewer)

  const route: FieldRouteStop[] = stops.map((stop, i) => ({
    visitId: stop.visitId,
    sequence: stop.sequence,
    addressLine1: stop.addressLine1,
    serviceLabel: SERVICE_LABELS[stop.serviceType],
    division: toFieldDivision(stop.divisionName),
    status: stop.status as VisitStatus,
    contextLabel: deriveContextLabel(stop, stops[i - 1]),
    skipLabel: deriveSkipLabel(stop),
    // DERIVED FROM `deriveCrewNotes`, not from the flag columns directly (TURF-028 (c)). Reading the
    // columns here would duplicate the service-type scoping from item (b) and the two copies would
    // drift — a flag suppressed on the stop detail reappearing on the route list is the worse
    // direction of that bug, because the list is what the driver plans from.
    flags: deriveCrewNotes(stop)
      .map((note) => note.flag)
      .filter((flag): flag is NonNullable<typeof flag> => flag !== null),
    // `customerStatus` was already SELECTed by todays-route.ts and dropped here, which meant the
    // crew screen could not see the one customer fact it is entitled to. This is the only
    // customer field that crosses into the field view model, and it crosses as a rendered
    // instruction rather than as the status value — the crew screen has no business branching on
    // account state, only on "work this or not".
    hold: deriveHold(stop),
  }))

  // The stop the crew is standing at: whatever is in progress, else the first not-yet-done
  // stop. A day with everything closed out correctly yields null and the empty state.
  const activeIndex = stops.findIndex((s) => s.status === 'in_progress')
  const nextIndex = stops.findIndex((s) => s.status === 'scheduled')
  const currentIndex = activeIndex !== -1 ? activeIndex : nextIndex
  const current = currentIndex === -1 ? undefined : stops[currentIndex]

  // Measured from arrival once the crew is on site, so a five-hour job does not lose the names halfway.
  const carriedNames = current
    ? await getPreviousStopNames(viewer, current.visitId, current.arrivalAt ?? new Date())
    : null

  const toStopDetail = async (current: RouteStop): Promise<CurrentVisit> => {
    const elapsedMinutes =
      current.arrivalAt === null
        ? null
        : Math.max(0, Math.round((Date.now() - current.arrivalAt.getTime()) / 60_000))

    return {
      visitId: current.visitId,
      propertyId: current.propertyId,
      addressLine1: current.addressLine1,
      city: current.city,
      division: toFieldDivision(current.divisionName),
      serviceType: current.serviceType as ServiceType,
      serviceLabel: SERVICE_LABELS[current.serviceType],
      status: current.status as VisitStatus,
      // Passed through as DATA, not only as the derived standing note above — the materials control
      // compares what was spread against what is permitted, and that needs the enum rather than a
      // sentence (TURF-028's capture).
      isNoSalt: current.isNoSalt,
      noSaltAlternative: current.noSaltAlternative,
      // The ESTIMATE only. Average-actual is an office analysis figure; putting it in front
      // of a crew turns a planning number into a stopwatch (CORRECTION 2).
      estimatedMinutes: current.estimatedServiceMinutes,
      startedAtLabel: current.arrivalAt === null ? null : formatTime(current.arrivalAt),
      // The instant, alongside the label, because the completion payload needs a real timestamp
      // and a formatted "9:22am" cannot be parsed back into one without inventing a zone
      // (TURF-013). toISOString always carries 'Z', which is what the `instant` validator wants.
      arrivalAtIso: current.arrivalAt === null ? null : current.arrivalAt.toISOString(),
      elapsedMinutes,
      // Required by completeVisit and by visits_complete_requires_costing. Falls back to the
      // viewer's crew label rather than empty: a completion with no crew is rejected at the
      // boundary, and the crew standing there is the answer in every real case.
      assignedCrew: current.assignedCrew ?? viewer.crewLabel ?? 'Unassigned',

      navigationHref: deriveNavigationHref(current),
      crewNotes: deriveCrewNotes(current),
      crewNotesUpdatedLabel: deriveCrewNotesUpdatedLabel(current),
      scope: deriveScope(current),
      lastVisit: await deriveLastVisit(current, deps.fileStore),
      // A held stop is still THE CURRENT STOP — it is not skipped over silently. The crew has to
      // be told, at the address, that this one is not to be worked; quietly advancing past it
      // would leave them wondering why the route jumped and inviting them to open it anyway.
      hold: deriveHold(current),
      closedLabel:
        current.status === 'complete'
          ? `Finished${current.completedAt === null ? '' : ` ${formatTime(current.completedAt)}`}`
          : deriveSkipLabel(current),
    }
  }

  // EVERY STOP, not only the current one: the crew reads the next gate code from the route, and in a
  // dead zone the page they already have is the only place it can come from (TURF-085).
  const visits = await Promise.all(stops.map(toStopDetail))
  const currentVisit = visits[currentIndex] ?? null

  const { paceLabel, isAheadOfPace } = derivePace(stops)
  const remaining = stops.filter((s) => s.status === 'scheduled' || s.status === 'in_progress').length

  const day: FieldDay = {
    dayLabel: formatWeekday(parseCalendarDate(localDate)),
    crewLabel: viewer.crewLabel ?? current?.assignedCrew ?? 'Unassigned',
    sequence: current?.sequence ?? stops.length,
    totalStops: stops.length,
    remainingStops: remaining,
    paceLabel,
    isAheadOfPace,
    currentVisit,
    visits,
    route,
    // THE STEPPER'S STARTING COUNT (TURF-020). Resolved from the day's own completed stops in route
    // order, so a crew of three that has closed out two stops sees 3 on the third rather than 1.
    //
    // Filtered to COMPLETED stops on purpose. A skipped stop records no headcount, and a scheduled
    // one has not happened — including either would let a null overwrite a real count and send the
    // stepper back to 1 mid-route.
    initialCrewSize: resolveInitialCrewSize(
      stops.filter((stop) => stop.status === 'complete').map((stop) => stop.crewSize),
    ),
    carriedNames,
  }

  // THE TRIPWIRE, AT THE ONLY CREW READ BOUNDARY THERE IS.
  //
  // Two things already stop money reaching a tablet: todays-route.ts omits the money COLUMN
  // from the SELECT for a viewer without `financials:read`, and `FieldDay` has no field able to
  // hold a price. Both are good. Neither is checked at runtime — the first is a conditional
  // spread a refactor can flatten, and the second only constrains code that TypeScript sees
  // (a `...stop` spread, a `Record<string, unknown>`, or a later `any` walks past it). This is
  // the third layer: it inspects the object actually being handed to the render.
  //
  // WHY HERE. This is the last statement before the assembled payload leaves server code for
  // an RSC serialization, and it is the ONLY function the field page calls. One call site
  // covers every crew read of the day; putting it in the page instead would need re-adding on
  // every future field route.
  //
  // WHY A THROW IS THE RIGHT CALL DESPITE ADR-0003 § 3. Field-app failures queue rather than
  // fail — but § 3 is about a crew's WRITE on a dead connection, not about a server-side
  // programming bug. This is § 2: a leak here means a read path is wrong, and there is no
  // honest degraded rendering of "we assembled a payload containing the customer's revenue".
  // The cost of throwing is a crew seeing /today/error.tsx with a retry; the cost of not
  // throwing is per-job revenue on a tablet screen, which CLAUDE.md makes office-only forever
  // and which cannot be un-seen. The false-positive class that made this dangerous — the old
  // substring pattern matching `totalStops` — is fixed in roles.ts, and the full FieldDay key
  // set is asserted clean by test, so this cannot throw on well-formed data.
  assertNoRestrictedFields(viewer.role, day)

  return day
}
