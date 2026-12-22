// The office property record, assembled for the screen that renders it.
//
// WHY THIS FILE EXISTS
// `property-activity.ts` returns database rows: exact column values, string decimals, raw
// storage keys. `src/components/office/property-view-model.ts` wants a view model: formatted
// labels, presigned photo URLs, and two derived figures the database does not store
// (average actual service time with its sample size, and the labor-overage flag).
//
// Putting that mapping in a Server Component would duplicate it on every page that shows a
// property. Putting it in the row query would make the row query know about presentation.
// So it lives here — one seam, one place to test.
//
// This module is the ONLY thing the property page calls.

import 'server-only'

import { and, asc, eq, isNull } from 'drizzle-orm'

import { db } from '@/db/client'
import { customers } from '@/db/schema/customers'
import { properties } from '@/db/schema/properties'
import { can } from '@/lib/auth'
import { formatDate, formatMinutes, parseCalendarDate } from '@/lib/datetime'
import { activityLimitFor, type ActivityHistory } from './activity-history'
import type { FileStore } from '@/adapters/storage/types'
import type {
  ActivityEntry,
  CustomerOption,
  PropertyFormValues,
  PropertyRecord,
  ServiceType,
  SkipDetails,
  StandingCrewNote,
  VisitMaterials,
  VisitPhoto,
  VisitStatus,
} from '@/components/office/property-view-model'
import { noPileNoteBody, noSaltNoteBody } from '@/components/office/property-view-model'

import {
  getPropertyActivityThread,
  type PropertyActivityPhoto,
  type PropertyActivityVisit,
  type PropertyActivityThread,
} from './property-activity'
import type { Viewer } from './viewer'

/** How long a photo read URL stays valid. Long enough to browse a thread, not to share. */
const PHOTO_URL_TTL_SECONDS = 60 * 15

/** Actual labor over estimate by this fraction earns a warning on the entry. */
const OVERAGE_THRESHOLD = 0.15

export type GetPropertyRecordDeps = {
  /**
   * Optional so the page can render without object storage configured — photos then carry
   * no URL rather than the whole page failing. A property record is still useful without
   * its pictures; it is not useful with a 500.
   */
  fileStore?: FileStore
}

/**
 * Compute average actual service minutes from completed visits.
 *
 * CORRECTION 2 (docs/domain-rules.md): an estimate and an actual are different numbers and
 * the screen shows both. Derived from the arrival→departure span, not `laborHours`, because
 * labor hours are multiplied by crew size and would double-count a two-person crew.
 */
function deriveAverageActualMinutes(visits: readonly PropertyActivityVisit[]): {
  averageActualMinutes: number | null
  sampleSize: number
} {
  // flatMap rather than filter().map(): a filter cannot narrow the type of a LATER map, so the
  // previous version re-asserted both timestamps with `!` — two unchecked assertions guarded
  // only by a predicate the compiler had already forgotten. Narrowing in one pass means the
  // non-null-ness is proven where it is used.
  const spans = visits.flatMap((v) => {
    if (v.status !== 'complete' || v.arrivalAt === null || v.departureAt === null) return []
    const minutes = (v.departureAt.getTime() - v.arrivalAt.getTime()) / 60_000
    // A negative or absurd span means bad data, not a fast crew. Excluded rather than averaged
    // in, where one bad row would skew the figure a quote gets built from.
    return minutes > 0 && minutes < 24 * 60 ? [minutes] : []
  })

  // One completed visit is a legitimate average with a sample size of 1 — the screen shows the
  // sample size next to it, so the operator judges the weight. There is no minimum threshold;
  // an earlier MIN_SAMPLE_FOR_AVERAGE = 1 constant expressed a rule it did not actually impose.
  if (spans.length === 0) {
    return { averageActualMinutes: null, sampleSize: 0 }
  }

  const total = spans.reduce((sum, m) => sum + m, 0)
  return {
    averageActualMinutes: Math.round(total / spans.length),
    sampleSize: spans.length,
  }
}

/**
 * Standing crew notes, high-stakes flags first.
 *
 * The boolean flag columns exist precisely so a gate code or a dog warning is not buried in
 * free text (domain-rules §6). They render above the prose.
 */
function deriveStandingNotes(
  property: PropertyActivityThread['property'],
): readonly StandingCrewNote[] {
  const notes: StandingCrewNote[] = []

  if (property.requiresAccessCode) {
    notes.push({
      id: 'flag-access-code',
      body: property.gateDetails ?? 'Access code required — see gate details.',
      flag: 'access_code',
    })
  }
  if (property.hasAnimalWarning) {
    notes.push({
      id: 'flag-animal',
      body: 'Animal on property. Confirm secured before opening any gate.',
      flag: 'animal_warning',
    })
  }
  if (property.isNoSalt) {
    notes.push({
      id: 'flag-no-salt',
      body: noSaltNoteBody(property.noSaltAlternative),
      flag: 'no_salt',
    })
  }
  // Unscoped here like the other flags: the office record has no service type, and planning a
  // winter at agreement time is exactly when the pile restriction needs to be in view.
  if (property.snowPileRestrictions !== null && property.snowPileRestrictions.trim() !== '') {
    notes.push({
      id: 'flag-no-pile',
      body: noPileNoteBody(property.snowPileRestrictions),
      flag: 'no_pile',
    })
  }

  for (const [key, body] of [
    ['notes', property.crewNotes],
    ['obstacles', property.obstacles],
    ['slope', property.slopeNotes],
    ['parking', property.parkingNotes],
  ] as const) {
    if (body && body.trim() !== '') {
      notes.push({ id: `note-${key}`, body: body.trim(), flag: null })
    }
  }

  return notes
}

function deriveMaterials(visit: PropertyActivityVisit): VisitMaterials | null {
  // Conditional, not an empty row: mowing bills no materials, snow always does
  // (CORRECTION 7). Money keys are absent entirely for a crew caller, so `in` — not a
  // null check — decides whether they are readable.
  const hasSummary = visit.materialsUsed !== null && visit.materialsUsed.trim() !== ''
  // Named for what it holds. This was `costMicros` while carrying the BILLED value, which is
  // probably how a `costMicros: null` field ended up on the view model beside it.
  const billedMicros =
    'materialsBilledMicros' in visit ? (visit.materialsBilledMicros ?? null) : null
  if (!hasSummary && billedMicros === null) return null

  // No cost figure. `visits.materials_cost_micros` is written but deliberately never selected
  // for this page — see the comment on `VisitMaterials`. Materials margin is a Slice 6 report.
  return {
    summary: visit.materialsUsed?.trim() ?? 'Materials used',
    billedMicros,
  }
}

function deriveSkip(visit: PropertyActivityVisit): SkipDetails | null {
  if (visit.status !== 'skipped' || visit.skipReason === null) return null

  return {
    reason: visit.skipReason as SkipDetails['reason'],
    note: visit.skipNote,
    // A skipped visit is not billable unless explicitly marked. `isBillable` is nullable
    // and only meaningful when skipped, so null means "not billed".
    isBillable: visit.isBillable === true,
    // The rescheduled-to visit is a forward reference; the label needs its row, which this
    // thread may not contain. Resolved below, where the full visit list is in scope.
    rescheduledTo: null,
  }
}

function deriveOverageNote(
  visit: PropertyActivityVisit,
  estimatedMinutes: number | null,
): string | null {
  if (estimatedMinutes === null || visit.arrivalAt === null || visit.departureAt === null) {
    return null
  }
  const actualMinutes = (visit.departureAt.getTime() - visit.arrivalAt.getTime()) / 60_000
  if (actualMinutes <= 0) return null

  const overage = (actualMinutes - estimatedMinutes) / estimatedMinutes
  if (overage < OVERAGE_THRESHOLD) return null

  return `Ran ${formatMinutes(Math.round(actualMinutes - estimatedMinutes))} over estimate`
}

async function derivePhotos(
  photos: readonly PropertyActivityPhoto[],
  fileStore: FileStore | undefined,
): Promise<readonly VisitPhoto[]> {
  if (photos.length === 0) return []

  // Presigned, never a raw bucket URL: photo evidence attaches to a customer's property and
  // must not be world-readable by anyone who guesses a key (adapters/storage/types.ts).
  return Promise.all(
    photos.map(async (photo) => {
      // NULL, NOT '' — and the difference is a real bug rather than a style preference.
      //
      // An unsignable photo used to yield an empty string, on the reasoning that one broken photo
      // must not take down a page. That reasoning is right; the sentinel was wrong. `<img src="">`
      // does not render a placeholder: the browser resolves the empty string against the current
      // document and RE-REQUESTS THE WHOLE PAGE. Next warns about it explicitly, and it showed up
      // in the e2e log four times per run:
      //
      //   An empty string ("") was passed to the src attribute. This may cause the browser to
      //   download the whole page again over the network.
      //
      // So the failure mode of "storage is unconfigured" was a duplicate page load per photo,
      // against a demo whose whole point is being cheap to host. Null lets the component render
      // nothing at all, which is what the original comment intended.
      let url: string | null = null
      if (fileStore) {
        const signed = await fileStore.getSignedUrl(photo.storageKey, PHOTO_URL_TTL_SECONDS)
        if (signed.ok) url = signed.data.url
      }
      return {
        id: photo.id,
        url,
        alt: photo.caption ?? 'Job site photo',
      }
    }),
  )
}

/**
 * A plain note when the recorded headcount and the roster disagree (TURF-069). Never an error: an extra
 * hand or a day off is normal, and `crew_size` is the one that counts. An empty roster claims nothing, so
 * it cannot disagree.
 */
function deriveRosterNote(visit: PropertyActivityVisit): string | null {
  const { crewSize, rosterSize } = visit
  if (visit.status !== 'complete' || !crewSize || !rosterSize || crewSize === rosterSize) return null
  const people = crewSize === 1 ? '1 person' : `${crewSize} people`
  return `${people} recorded. The crew list shows ${rosterSize} on ${visit.assignedCrew} that day.`
}

function toActivityEntry(
  visit: PropertyActivityVisit,
  estimatedMinutes: number | null,
  photos: readonly VisitPhoto[],
): ActivityEntry {
  const occurredAt = visit.completedAt ?? visit.arrivalAt ?? parseCalendarDate(visit.scheduledDate)

  return {
    kind: 'visit',
    id: visit.id,
    status: visit.status as VisitStatus,
    serviceType: visit.serviceType as ServiceType,
    occurredAtLabel: formatDate(occurredAt),
    crewNote: visit.crewNote,
    whoWasHere: visit.whoWasHere,
    rosterNote: deriveRosterNote(visit),
    photos,
    materials: deriveMaterials(visit),
    // Spread, so the KEY stays absent when the row query omitted it for a viewer without
    // financials:read. Flattening to `null` would make a redacted row indistinguishable from a
    // seasonal-flat push, and the renderer states that case as fact — "Seasonal contract — not
    // separately billed" — which would be a false claim about the business, not a hidden number.
    ...('revenueMicros' in visit ? { revenueMicros: visit.revenueMicros ?? null } : {}),
    // Invoicing is not in Slice 1 (visits.invoice_id is a nullable seam with no FK yet).
    invoice: null,
    accumulationInches: visit.accumulationInches,
    // Structured service area arrives with the snow contract work in a later slice; until
    // then the crew note carries it.
    serviceArea: null,
    laborHoursLabel: visit.laborHours === null ? null : `${visit.laborHours} hr`,
    assignedCrew: visit.assignedCrew,
    assists: visit.assists.map((assist) => ({
      crewId: assist.crewId,
      crewName: assist.crewName,
      hoursLabel: assist.laborHours === null ? null : `${assist.laborHours} hr`,
      // Pluralised here rather than in the component: the renderer states facts, and "1 people" is
      // the kind of thing that survives review because it only appears on the one row where a single
      // hand came over to help.
      peopleLabel:
        assist.assistingCrewSize === null
          ? null
          : `${assist.assistingCrewSize} ${assist.assistingCrewSize === 1 ? 'person' : 'people'}`,
    })),
    overageNote: deriveOverageNote(visit, estimatedMinutes),
    skip: deriveSkip(visit),
    // A snow visit's timestamps ARE the liability record — that is why arrival and
    // departure are required on one (domain-rules §4).
    isLiabilityRecord:
      visit.serviceType === 'snow' && visit.arrivalAt !== null && visit.departureAt !== null,
  }
}

/**
 * The office property record: property, customer, standing notes, and the unified activity
 * thread. Returns null when the property does not exist or the viewer may not see it.
 *
 * Money fields are absent, not null, for a viewer without `financials:read` — the row query
 * omits the keys so they never reach the RSC payload.
 */
export async function getPropertyRecord(
  propertyId: string,
  viewer: Viewer,
  deps: GetPropertyRecordDeps = {},
  options: { history?: ActivityHistory } = {},
): Promise<PropertyRecord | null> {
  const history = options.history ?? 'recent'
  const thread = await getPropertyActivityThread(propertyId, viewer, {
    limit: activityLimitFor(history),
  })
  if (thread === null) return null

  const { property, visits, limit } = thread
  const { averageActualMinutes, sampleSize } = deriveAverageActualMinutes(visits)

  const photosByVisit = await Promise.all(
    visits.map((visit) => derivePhotos(visit.photos, deps.fileStore)),
  )

  const activity = visits.map((visit, i) =>
    toActivityEntry(visit, property.estimatedServiceMinutes, photosByVisit[i] ?? []),
  )

  // Resolve the rain-delay chain now that every entry is in scope: skipped Aug 7 →
  // completed Aug 8 (CORRECTION 5). A forward reference outside this page's window stays
  // null rather than triggering another query.
  const byId = new Map(activity.map((entry) => [entry.id, entry]))
  for (const [i, visit] of visits.entries()) {
    const entry = activity[i]
    if (!entry?.skip || visit.rescheduledToVisitId === null) continue
    const target = byId.get(visit.rescheduledToVisitId)
    if (!target) continue
    entry.skip = {
      ...entry.skip,
      rescheduledTo: {
        visitId: target.id,
        dateLabel: target.occurredAtLabel,
        status: target.status,
      },
    }
  }

  return {
    property: {
      id: property.id,
      addressLine1: property.addressLine1,
      addressLine2: property.addressLine2,
      city: property.city,
      state: property.state,
      postalCode: property.postalCode,
      propertyType: property.type,
      turfAreaSqft: property.turfAreaSqft,
      gateDetails: property.gateDetails,
      slopeNotes: property.slopeNotes,
      obstacles: property.obstacles,
      parkingNotes: property.parkingNotes,
      // The raw column for the inline editor to open on, NOT the derived `crewNotes` array below
      // — see the field comment on PropertyDetails for why reopening an editor on the derived form
      // would fuse four columns into one and destroy three of them (TURF-002).
      crewNotesRaw: property.crewNotes ?? '',
      // CORRECTION 2: an estimate and an actual are two numbers, never one. CORRECTION 1
      // is enforced by absence — there is no drive-time field here, because drive time is
      // route-sequence dependent and belongs on a route stop.
      serviceTime: {
        estimatedMinutes: property.estimatedServiceMinutes,
        averageActualMinutes,
        sampleSize,
      },
    },
    customer: {
      id: property.customerId,
      name: property.customerName,
      status: property.customerStatus,
      // Contact details, so the office can phone the customer from the record they are already looking
      // at. These read empty until 2026-08-22: `property-activity.ts` selected only name and status, so
      // ContactPanel rendered its own empty state on every property in the book — a feature that was
      // built, wired, and silently useless, which is the same shape of defect as the property page
      // passing no `fileStore` and showing no photos.
      phone: property.customerPhone,
      email: property.customerEmail,
      // STILL NULL, and deliberately. `invoice_delivery_method` and payment terms ARE restricted
      // financial fields (src/lib/auth/roles.ts), and this screen has no reader for them — selecting
      // them to render a "prefers email invoices" line would put money-adjacent data in a payload for
      // decoration. If the office needs it, it belongs on the customer record, which is authorized for it.
      preferencesLabel: null,
      customerSinceLabel:
        property.customerSince === null
          ? null
          : `Customer since ${parseCalendarDate(property.customerSince).getFullYear()}`,
    },
    // Recurrence is out of Slice 1 (visits.agreement_id is a nullable seam). Empty until
    // agreements exist, so the screen shows its empty state rather than inventing cadence.
    agreements: [],
    crewNotes: deriveStandingNotes(property),
    activity,
    // A full page means there is probably more behind it. Compared against the limit the query
    // REPORTS rather than a literal 25 duplicated from the other module: the two could drift,
    // and the failure is silent either way — a hidden button over a property with four years of
    // history, or a button that loads nothing.
    hasEarlierActivity: visits.length >= limit,
    earlierActivityRangeLabel: null,
    activityHistory: history,
  }
}

// ---------------------------------------------------------------------------
// The write path's reads (TURF-002, TURF-010)
// ---------------------------------------------------------------------------

/**
 * The property, shaped for the edit form.
 *
 * EVERY VALUE IS A STRING, and that is the point of a separate function rather than reusing
 * `getPropertyRecord`. A form input holds a string; the record's view model holds numbers and
 * derived labels ("45 min", an average over ten visits). Feeding a formatted label back into an
 * input is how "45 min" gets saved as a service-time estimate and rejected — and feeding a DERIVED
 * average back in would be worse, because it would silently overwrite the owner's own estimate with
 * a number the app computed (ADR-0014: a form never round-trips a derived figure).
 *
 * Returns null both when the property does not exist and when the viewer may not see it — the two
 * are deliberately indistinguishable, so a 404 cannot be used to probe which property ids are real.
 *
 * Gated on `property:write` rather than a read permission: the only caller is the edit form, and
 * this is the row it is about to overwrite. Re-checked here even though the page and the action
 * both authorize — defence in depth costs one comparison and the failure direction is a 404.
 *
 * NO MONEY COLUMN IS SELECTED because `properties` has none: pricing lives on agreements and
 * visits. The four geocode columns are also absent — the form does not set them (they move as one
 * unit under `properties_geocode_complete`) so shipping them into an RSC payload would be an unread
 * column on a page that cannot change it.
 */
export async function getPropertyForEdit(
  viewer: Viewer,
  propertyId: string,
): Promise<PropertyFormValues | null> {
  if (!can(viewer.role, 'property:write')) return null

  const rows = await db
    .select({
      id: properties.id,
      customerId: properties.customerId,
      label: properties.label,
      addressLine1: properties.addressLine1,
      addressLine2: properties.addressLine2,
      city: properties.city,
      state: properties.state,
      postalCode: properties.postalCode,
      type: properties.type,
      turfAreaSqft: properties.turfAreaSqft,
      estimatedServiceMinutes: properties.estimatedServiceMinutes,
      gateDetails: properties.gateDetails,
      obstacles: properties.obstacles,
      slopeNotes: properties.slopeNotes,
      parkingNotes: properties.parkingNotes,
      crewNotes: properties.crewNotes,
      requiresAccessCode: properties.requiresAccessCode,
      hasAnimalWarning: properties.hasAnimalWarning,
      isNoSalt: properties.isNoSalt,
      noSaltAlternative: properties.noSaltAlternative,
      snowPileRestrictions: properties.snowPileRestrictions,
    })
    .from(properties)
    .where(and(eq(properties.id, propertyId), isNull(properties.deletedAt)))
    .limit(1)

  const row = rows[0]
  if (row === undefined) return null

  return {
    id: row.id,
    customerId: row.customerId,
    label: row.label ?? '',
    addressLine1: row.addressLine1,
    addressLine2: row.addressLine2 ?? '',
    city: row.city,
    state: row.state,
    postalCode: row.postalCode,
    type: row.type,
    // Plain digits, no thousands separator: the value goes back into a number input and must
    // round-trip through the schema's `optionalPositiveInt` unchanged. `toLocaleString` here would
    // send "12,600" and be rejected on the next save — the same class of bug as a '$' in a money
    // input (see microsToEditableDollars in equipment-list.ts).
    turfAreaSqft: row.turfAreaSqft === null ? '' : String(row.turfAreaSqft),
    estimatedServiceMinutes:
      row.estimatedServiceMinutes === null ? '' : String(row.estimatedServiceMinutes),
    gateDetails: row.gateDetails ?? '',
    obstacles: row.obstacles ?? '',
    slopeNotes: row.slopeNotes ?? '',
    parkingNotes: row.parkingNotes ?? '',
    // NOT trimmed and NOT reflowed. The textarea gets the column verbatim so the newlines the
    // owner typed are the newlines they see when they come back to change one line of it
    // (TURF-002).
    crewNotes: row.crewNotes ?? '',
    requiresAccessCode: row.requiresAccessCode,
    hasAnimalWarning: row.hasAnimalWarning,
    isNoSalt: row.isNoSalt,
    noSaltAlternative: row.noSaltAlternative,
    snowPileRestrictions: row.snowPileRestrictions ?? '',
  }
}

/**
 * The accounts a new property can be attached to.
 *
 * TURF-010 has the customer auto-selected from context, and this list is what makes the form usable
 * anyway while `/customers` (TURF-009) does not exist — see the report's judgement call 2. When the
 * customer detail screen lands, it passes a `customerId` and this list becomes the fallback for the
 * one case that remains: reaching the form from the property list, where there is no account in
 * context to inherit.
 *
 * SUSPENDED ACCOUNTS ARE INCLUDED AND LABELLED. Adding a property to an account that is on hold for
 * non-payment is legitimate — the hold is about whether we do the work, not about whether the
 * address exists — and one of the seeded accounts is in exactly that state. Hiding it would leave
 * the operator unable to file a real property and with no explanation why. The label carries the
 * standing so the choice is informed rather than blocked.
 *
 * `status` is not a restricted field; `terms`, the tax-exempt certificate and the invoice-delivery
 * method are, and none of them is selected here (src/lib/auth/roles.ts).
 */
export async function getCustomerOptions(viewer: Viewer): Promise<readonly CustomerOption[]> {
  if (!can(viewer.role, 'property:write')) return []

  const rows = await db
    .select({ id: customers.id, name: customers.name, status: customers.status })
    .from(customers)
    .where(isNull(customers.deletedAt))
    // Alphabetical, and it is served by `customers_active_name_idx` — the operator scans this by
    // name, never by when the account was opened.
    .orderBy(asc(customers.name))

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    status: row.status,
  }))
}
