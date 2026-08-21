import type { PropertyRecord } from '@/components/office/property-view-model'
import { formatDate, formatDateWithSpan, parseCalendarDate } from '@/lib/datetime'

// STATIC PLACEHOLDER DATA — not seed data, not a fixture, not a fallback.
//
// `conduit` owns src/db/queries/** and src/actions/** concurrently, so this file stands in
// for the real read so the screen can be built, typechecked and reviewed against the exact
// shape it will receive. It satisfies `PropertyRecord` in full, which is the point: when the
// query lands, the page swaps one import and nothing in the component tree moves.
//
// TODO(TURF-006): replace with getPropertyRecord(id) from src/db/queries/properties.ts and
// delete this file.

function at(iso: string): Date {
  return new Date(iso)
}

export const PLACEHOLDER_PROPERTY_ID = '412-ridgeway'

export function placeholderPropertyRecord(id: string): PropertyRecord {
  const aug14 = parseCalendarDate('2026-08-14')
  const aug7 = parseCalendarDate('2026-08-07')
  const feb3 = parseCalendarDate('2026-02-03')
  const nov12 = parseCalendarDate('2025-11-12')

  return {
    property: {
      id,
      addressLine1: '1418 Kestrel Ridge Ln',
      addressLine2: null,
      city: 'Westfield',
      state: 'IN',
      postalCode: '46074',
      propertyType: 'residential',
      turfAreaSqft: 8400,
      // CORRECTION 2: an estimate and an average actual, never one conflated number.
      serviceTime: { estimatedMinutes: 45, averageActualMinutes: 52, sampleSize: 10 },
      gateDetails: 'Yes — 36″ side',
      slopeNotes: 'Moderate, back',
      obstacles: '6 beds, 3 trees',
      parkingNotes: 'Street parking, do not block the mailbox',
      // CORRECTION 1: no drive-time field exists on a property. It is route-dependent.
    },
    customer: {
      id: 'cust-hollen',
      name: 'Marge Hollen',
      phone: '(317) 555-0148',
      email: 'm.hollen@example.com',
      preferencesLabel: 'Prefers email · Invoices emailed via QuickBooks',
      customerSinceLabel: 'Customer since Apr 2022',
      status: 'active',
    },
    agreements: [
      { id: 'agr-lawn', division: 'lawncare', cadenceLabel: 'weekly' },
      { id: 'agr-snow', division: 'snow', cadenceLabel: 'seasonal flat' },
    ],
    crewNotes: [
      { id: 'n1', body: 'Gate code 4417. Latch sticks — lift, don’t pull.', flag: 'access_code' },
      { id: 'n2', body: 'Two dogs. Confirm they’re inside before opening the gate.', flag: 'animal_warning' },
      { id: 'n5', body: 'Snow: driveway only, no salt — dog paws. Owner requested.', flag: 'no_salt' },
      { id: 'n3', body: 'Do not blow clippings toward the pool.', flag: null },
      { id: 'n4', body: 'Bag clippings Apr–Jun only; mulch rest of season.', flag: null },
    ],
    activity: [
      {
        kind: 'visit',
        id: 'v-aug14',
        status: 'complete',
        serviceType: 'mowing',
        occurredAtLabel: formatDateWithSpan(
          aug14,
          at('2026-08-14T13:12:00Z'),
          at('2026-08-14T13:58:00Z'),
        ),
        sortKey: '2026-08-14',
        crewNote: 'Front bed edged. Sprinkler head cracked near mailbox — flagged.',
        photos: [
          { id: 'p1', url: '/placeholder-photo.svg', alt: 'Front lawn after mowing, Aug 14' },
          { id: 'p2', url: '/placeholder-photo.svg', alt: 'Cracked sprinkler head near mailbox' },
        ],
        // Mowing records no billable materials — gas and trimmer line are overhead.
        materials: null,
        revenueMicros: 52_000_000n,
        invoice: { id: 'inv-1184', number: '#1184' },
        accumulationInches: null,
        serviceArea: null,
        laborHoursLabel: '0.77 labor hrs · 1 crew',
        overageNote: null,
        skip: null,
        isLiabilityRecord: false,
      },
      {
        kind: 'visit',
        id: 'v-aug7',
        status: 'skipped',
        serviceType: 'mowing',
        occurredAtLabel: formatDate(aug7),
        sortKey: '2026-08-07',
        crewNote: null,
        photos: [],
        materials: null,
        revenueMicros: null,
        invoice: null,
        accumulationInches: null,
        serviceArea: null,
        laborHoursLabel: null,
        overageNote: null,
        skip: {
          reason: 'rain',
          note: '1.4″ overnight',
          isBillable: false,
          rescheduledTo: { visitId: 'v-aug8', dateLabel: formatDate(parseCalendarDate('2026-08-08')), status: 'complete' },
        },
        isLiabilityRecord: false,
      },
      {
        kind: 'visit',
        id: 'v-feb3',
        status: 'complete',
        serviceType: 'snow',
        occurredAtLabel: formatDateWithSpan(feb3, at('2026-02-03T09:22:00Z'), at('2026-02-03T09:51:00Z')),
        sortKey: '2026-02-03',
        crewNote: 'Driveway and front walk cleared. Stairs sanded, no salt per standing note.',
        photos: [{ id: 'p3', url: '/placeholder-photo.svg', alt: 'Cleared driveway, timestamped 4:51am Feb 3' }],
        // CORRECTION 7: the snow visit now carries its materials line. Sand rather than
        // salt, because this property has a standing no_salt note — salting it would be the
        // liability event the flag exists to prevent.
        materials: { summary: '40 lbs traction sand (no salt — standing note)', costMicros: 6_400_000n, billedMicros: null },
        revenueMicros: null,
        invoice: null,
        accumulationInches: '3.1',
        serviceArea: 'Driveway + walk + stairs',
        laborHoursLabel: '0.48 labor hrs · solo plow',
        overageNote: null,
        skip: null,
        isLiabilityRecord: true,
      },
      {
        kind: 'visit',
        id: 'v-nov12',
        status: 'complete',
        serviceType: 'cleanup_fall',
        occurredAtLabel: formatDate(nov12),
        sortKey: '2025-11-12',
        crewNote: '11 bags hauled. Heavier than quoted — oaks dropped late.',
        photos: [],
        materials: { summary: '11 bags hauled — disposal', costMicros: 34_000_000n, billedMicros: 34_000_000n },
        revenueMicros: 485_000_000n,
        invoice: { id: 'inv-0994', number: '#0994' },
        accumulationInches: null,
        serviceArea: null,
        laborHoursLabel: '5.5 labor hrs',
        overageNote: 'ran 1.5 hrs over estimate',
        skip: null,
        isLiabilityRecord: false,
      },
    ],
    hasEarlierActivity: true,
    earlierActivityRangeLabel: '2022–2025',
  }
}
