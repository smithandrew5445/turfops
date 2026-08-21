import type { FieldDay } from '@/components/field/field-view-model'
import { formatDate, formatWeekday, parseCalendarDate } from '@/lib/datetime'

// STATIC PLACEHOLDER DATA — `conduit` owns src/db/queries/**, so this stands in for the real
// read and pins the exact shape the screen consumes.
//
// Note there is no revenue, rate or invoice anywhere in here, and there cannot be: `FieldDay`
// has no field to put one in (src/components/field/field-view-model.ts).
//
// TODO(TURF-007): replace with getTodayForCrew(scope) from src/db/queries/visits.ts, scoped by
// visitScopeFor(role, …), and delete this file.

export function placeholderFieldDay(): FieldDay {
  const today = parseCalendarDate('2026-08-20')

  return {
    dayLabel: formatWeekday(today),
    crewLabel: 'Crew A',
    sequence: 3,
    totalStops: 9,
    remainingStops: 6,
    paceLabel: '+8 min',
    isAheadOfPace: true,
    currentVisit: {
      visitId: 'v-current',
      propertyId: '412-ridgeway',
      addressLine1: '1418 Kestrel Ridge Ln',
      city: 'Westfield',
      division: 'lawncare',
      serviceType: 'mowing',
      serviceLabel: 'Mowing',
      status: 'in_progress',
      estimatedMinutes: 45,
      startedAtLabel: '9:12am',
      elapsedMinutes: 12,
      // geo: hands off to whatever maps app the crew actually uses, rather than pinning them
      // to one vendor's deep link (portability budget).
      navigationHref: 'geo:39.9967,-86.1275?q=412+Ridgeway+Dr,+Westfield,+IN+46074',
      crewNotes: [
        { id: 'n1', body: 'Gate code 4417. Latch sticks — lift, don’t pull.', flag: 'access_code' },
        { id: 'n2', body: 'Two dogs — confirm inside before opening gate.', flag: 'animal_warning' },
        { id: 'n5', body: 'Snow: driveway only, no salt — dog paws.', flag: 'no_salt' },
        { id: 'n3', body: 'Don’t blow clippings toward the pool.', flag: null },
        { id: 'n4', body: 'Bag clippings Apr–Jun. Mulch after.', flag: null },
      ],
      scope: [
        { id: 's1', label: 'Mow', qualifier: '8,400 sq ft', isDone: true },
        { id: 's2', label: 'Trim & edge walks', qualifier: null, isDone: true },
        { id: 's3', label: 'Blow hardscape', qualifier: null, isDone: false },
        { id: 's4', label: 'Bag clippings', qualifier: '(Apr–Jun)', isDone: false },
      ],
      lastVisit: {
        dateLabel: formatDate(parseCalendarDate('2026-08-14')),
        crewNote: 'Front bed edged. Sprinkler head cracked near mailbox — flagged.',
        photos: [
          { id: 'lp1', url: '/placeholder-photo.svg', alt: 'Front lawn after mowing, Aug 14' },
          { id: 'lp2', url: '/placeholder-photo.svg', alt: 'Cracked sprinkler head near mailbox' },
        ],
      },
    },
    route: [
      {
        visitId: 'v-1',
        sequence: 1,
        addressLine1: '218 Locust Ln',
        serviceLabel: 'Mowing',
        division: 'lawncare',
        status: 'complete',
        contextLabel: '8:14am',
        skipLabel: null,
      },
      {
        visitId: 'v-2',
        sequence: 2,
        addressLine1: '224 Locust Ln',
        serviceLabel: 'Mowing',
        division: 'lawncare',
        status: 'complete',
        contextLabel: '8:52am',
        skipLabel: null,
      },
      {
        visitId: 'v-current',
        sequence: 3,
        addressLine1: '1418 Kestrel Ridge Ln',
        serviceLabel: 'Mowing',
        division: 'lawncare',
        status: 'in_progress',
        contextLabel: 'In progress · 12 min',
        skipLabel: null,
      },
      {
        visitId: 'v-4',
        sequence: 4,
        addressLine1: '418 Ridgeway Dr',
        serviceLabel: 'Mowing',
        division: 'lawncare',
        status: 'scheduled',
        // CORRECTION 1: drive time lives on the ROUTE STOP, computed from this stop's position
        // in today's sequence. Two doors down from stop 3 — the same address is 14 minutes away
        // if the route runs in a different order.
        contextLabel: '2 min away',
        skipLabel: null,
      },
      {
        visitId: 'v-5',
        sequence: 5,
        addressLine1: '1102 Braeburn Ct',
        serviceLabel: 'Mulch install · 3.5 hr',
        division: 'landscape',
        status: 'scheduled',
        contextLabel: '9 min drive',
        skipLabel: null,
      },
      {
        visitId: 'v-6',
        sequence: 6,
        addressLine1: '85 Wheeler Rd',
        serviceLabel: 'Mowing',
        division: 'lawncare',
        status: 'scheduled',
        contextLabel: '14 min drive',
        skipLabel: null,
      },
      {
        visitId: 'v-7',
        sequence: 7,
        addressLine1: '91 Wheeler Rd',
        serviceLabel: 'Mowing',
        division: 'lawncare',
        status: 'skipped',
        contextLabel: null,
        skipLabel: 'Skipped — standing water',
      },
      {
        visitId: 'v-8',
        sequence: 8,
        addressLine1: '7 Kestrel Way',
        serviceLabel: 'Mowing + trim · 45 min',
        division: 'lawncare',
        status: 'scheduled',
        contextLabel: '6 min drive',
        skipLabel: null,
      },
      {
        visitId: 'v-9',
        sequence: 9,
        addressLine1: '15 Kestrel Way',
        serviceLabel: 'Mowing · 30 min',
        division: 'lawncare',
        status: 'scheduled',
        contextLabel: '1 min away',
        skipLabel: null,
      },
    ],
    notePresets: [
      { id: 'extra_trimming', label: 'Extra trimming' },
      { id: 'turf_issue', label: 'Turf issue' },
      { id: 'irrigation_issue', label: 'Irrigation issue' },
      { id: 'debris_hauled', label: 'Debris hauled' },
      { id: 'pet_waste', label: 'Pet waste' },
      { id: 'gate_issue', label: 'Gate issue' },
    ],
  }
}

/** How many field updates are sitting in the device outbox. TODO(TURF-007): read the outbox. */
export const PLACEHOLDER_QUEUED_UPDATES = 2
