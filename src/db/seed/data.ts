import type { InferInsertModel } from 'drizzle-orm'

import { customers } from '@/db/schema/customers'
import { photos } from '@/db/schema/photos'
import { properties } from '@/db/schema/properties'
import { visitCrewAssists, visitStatusEvents, visits } from '@/db/schema/visits'
import { dollarsToMicros, type Micros } from '@/lib/money'

import {
  CREW_A,
  CREW_B,
  crewIdFor,
  DIVISION_LANDSCAPE,
  DIVISION_LAWNCARE,
  DIVISION_SNOW,
  USER_CREW,
  USER_OFFICE,
} from './accounts'
import { businessLocalDate } from '@/lib/datetime'

import {
  addDays,
  businessInstant,
  isSnowSeason,
  laborHours,
  mowCadenceEndFor,
  plusMinutes,
  weeklyFrom,
} from './calendar'
import { seedId } from './ids'

// The demo dataset. Realistic enough that a hiring manager reads it as a business's real book,
// and shaped so every Slice 1 screen has something to show.
//
// TODAY is whatever day the seed runs (see the note on the constant below — it used to be the
// literal '2026-08-21' and went stale overnight). History sits behind it, a handful of visits ahead
// of it, and TODAY itself carries a full route for BOTH crews — /today rendering an empty day is
// the single worst way this demo can open, so that date is the fixed point everything else hangs
// off rather than an afterthought.
//
// SEASONALITY, TWIN CITIES (TURF-076): mowing late Apr–late Oct, spring cleanup mid Apr–mid May,
// fall cleanup mid Oct–late Nov (leaf-driven), snow mid Nov–late Mar with the peak Dec–Feb.
// A mow in January or a plow in July would tell a reader who knows this trade that nobody
// thought about it.
//
// MONEY: every amount goes through dollarsToMicros (src/lib/money.ts). There is not one bare
// integer literal in a *_micros field in this file, and `labor_hours` / `accumulation_inches`
// are numeric(n,m) DECIMAL STRINGS, which are a different thing entirely.

/**
 * The demo's "today" — DERIVED FROM THE CLOCK, not a frozen literal.
 *
 * It was hardcoded to '2026-08-21', which is correct for exactly one day. On the next one the crew
 * screen opened on "Stop 0 of 0" — the empty day the comment above calls the single worst way this
 * demo can open. I hit that live rather than in a test, because nothing tests the seed's date.
 *
 * It must be the ACTUAL current business date, not "the most recent weekday". `getTodayForCrew`
 * scopes a crew to `visit.scheduledDate === scope.localDate`, and that scope date is resolved from
 * the server clock — so any value other than today's date leaves the crew screen empty. An earlier
 * attempt anchored to the most recent Friday to keep the mowing cadence on a weekday; it produced
 * a tidier calendar and an empty route, which is the wrong trade. A Saturday route reads fine —
 * crews do catch up on a Saturday after a rain week — and an empty one reads as broken.
 *
 * `businessLocalDate()` rather than `new Date().toISOString()`: the business runs in
 * America/Chicago, and at 7pm Central the UTC date is already tomorrow. Using the UTC day would
 * put the route on a day the crew is not working for five hours every evening — the same class of
 * bug as the offline write queue's midnight problem.
 *
 * The seed KEYS still spell 2026-08-21 (`raghunathan-mow-2026-08-21` and friends). That is
 * deliberate and must not be "fixed": every id is a UUIDv5 of its key, so renaming a key orphans
 * the row it upserts and the demo grows a duplicate instead of updating one. The key is a stable
 * identity; TODAY is the value it carries.
 */
export const TODAY = businessLocalDate()

/**
 * WHETHER TODAY'S ROUTE IS A PLOW NIGHT (Nov 15 – Mar 31; see `isSnowSeason`).
 *
 * Today's stops keep the SAME keys, crews, statuses and order in both seasons; only the work changes
 * (`seasonal` below). That is deliberate: ids are UUIDv5 of the key, so a seasonal key would orphan rows
 * twice a year, and the e2e suite's structure (an in-progress stop, a held stop, a cross-crew assist,
 * a scheduled materials stop on the no-salt property) holds in both seasons by construction.
 */
export const IS_SNOW_SEASON = isSnowSeason(TODAY)

/** Where the weekly mowing history ends: TODAY in the growing season, Oct 31 in snow season. */
export const MOW_CADENCE_END = mowCadenceEndFor(TODAY)

/** The growing-season spec, or the snow-season one. Both must carry the same `key`. */
function seasonal<T extends { key: string }>(growing: T, snow: T): T {
  if (growing.key !== snow.key) {
    throw new Error(`seasonal(): ${growing.key} and ${snow.key} must share a key, or a row orphans`)
  }
  return IS_SNOW_SEASON ? snow : growing
}

type CustomerRow = InferInsertModel<typeof customers>
type PropertyRow = InferInsertModel<typeof properties>
type VisitRow = InferInsertModel<typeof visits>
/**
 * A visit row this file has definitely populated. `InferInsertModel` makes `id`, `status` and
 * `scheduledDate` optional (the column has a default, or Drizzle allows the DB to fill it), but
 * every row below sets all three — and the status-event derivation at the bottom reads them. This
 * type is what lets it read them without an assertion.
 */
type SeededVisit = VisitRow & {
  id: string
  status: NonNullable<VisitRow['status']>
  scheduledDate: string
}
type PhotoRow = InferInsertModel<typeof photos>
type AssistRow = InferInsertModel<typeof visitCrewAssists>
type StatusEventRow = InferInsertModel<typeof visitStatusEvents>

/** Throws rather than returning null: an unparseable literal in this file is a bug in this
 *  file, and a silently-null revenue would make the job-costing demo quietly wrong. */
function dollars(amount: string): Micros {
  const micros = dollarsToMicros(amount)
  if (micros === null) throw new Error(`Unparseable seed amount: ${amount}`)
  return micros
}

// ---------------------------------------------------------------------------------------------
// Customers. The billing entity, never the service location — one HOA is one customer with many
// properties (docs/domain-rules.md §5).
// ---------------------------------------------------------------------------------------------

const CUSTOMER_KEYS = [
  'hollen',
  'petrosky',
  'cofield',
  'boyce',
  'raghunathan',
  'ridgeline-hoa',
  'larkhaven-dental',
  'fernhollow-storage',
  'larkhaven-public-works',
  'nordgren-trust',
] as const

type CustomerKey = (typeof CUSTOMER_KEYS)[number]

export function customerId(key: CustomerKey): string {
  return seedId('customer', key)
}

export const customerRows: CustomerRow[] = [
  {
    id: customerId('hollen'),
    name: 'Marge Hollen',
    billingContactName: 'Marge Hollen',
    billingEmail: 'm.hollen@example.com',
    billingPhone: '(612) 555-0182',
    status: 'active',
    type: 'residential',
    terms: 'card_on_file',
    invoiceDeliveryMethod: 'email',
    customerSince: '2021-04-12',
  },
  {
    id: customerId('petrosky'),
    name: 'Dwayne Petrosky',
    billingContactName: 'Dwayne Petrosky',
    billingEmail: 'dpetrosky@example.com',
    billingPhone: '(612) 555-0141',
    status: 'active',
    type: 'residential',
    terms: 'due_on_receipt',
    invoiceDeliveryMethod: 'email',
    customerSince: '2023-05-02',
  },
  {
    id: customerId('cofield'),
    name: 'Renata Cofield',
    billingContactName: 'Renata Cofield',
    billingEmail: 'renata.cofield@example.com',
    billingPhone: '(612) 555-0167',
    status: 'active',
    type: 'residential',
    terms: 'net_15',
    invoiceDeliveryMethod: 'email',
    customerSince: '2024-03-18',
  },
  {
    // The suspended account. Non-payment must be able to block work in the field without
    // deleting the customer or their history (§5); Slice 2 renders the hard block.
    //
    // This row alone did NOT make that demoable, though it claimed to: his only visit was the
    // 2026-06-26 canceled one, so the block had nowhere to render. The visit that actually
    // demonstrates it is `boyce-kestrel-mow-2026-08-21`, on today's route. A customer whose
    // status drives a field-facing rule needs a visit ON the current day or the rule is invisible.
    id: customerId('boyce'),
    name: 'Harlan Boyce',
    billingContactName: 'Harlan Boyce',
    billingEmail: 'hboyce@example.com',
    billingPhone: '(612) 555-0138',
    status: 'suspended',
    type: 'residential',
    terms: 'due_on_receipt',
    invoiceDeliveryMethod: 'mail',
    billingAddressLine1: '86 Wrenfield Ct',
    billingCity: 'Fernhollow',
    billingState: 'MN',
    billingPostalCode: '55446',
    customerSince: '2022-06-07',
  },
  {
    id: customerId('raghunathan'),
    name: 'Priya Raghunathan',
    billingContactName: 'Priya Raghunathan',
    billingEmail: 'p.raghunathan@example.com',
    billingPhone: '(612) 555-0121',
    status: 'active',
    type: 'residential',
    terms: 'card_on_file',
    invoiceDeliveryMethod: 'email',
    customerSince: '2025-04-29',
  },
  {
    id: customerId('ridgeline-hoa'),
    name: 'Ridgeline Commons HOA',
    billingContactName: 'Gail Sturdivant, Property Manager',
    billingEmail: 'gsturdivant@example.com',
    billingPhone: '(612) 555-0144',
    status: 'active',
    type: 'commercial',
    terms: 'net_30',
    invoiceDeliveryMethod: 'email',
    billingAddressLine1: '640 Commerce Way',
    billingAddressLine2: 'Suite 210',
    billingCity: 'Larkhaven',
    billingState: 'MN',
    billingPostalCode: '55369',
    customerSince: '2020-02-24',
  },
  {
    id: customerId('larkhaven-dental'),
    name: 'Larkhaven Family Dental',
    billingContactName: 'Bethany Kruse',
    billingEmail: 'ap@example.com',
    billingPhone: '(612) 555-0190',
    status: 'active',
    type: 'commercial',
    terms: 'net_15',
    invoiceDeliveryMethod: 'quickbooks',
    billingAddressLine1: '5100 Larkhaven Pkwy',
    billingCity: 'Larkhaven',
    billingState: 'MN',
    billingPostalCode: '55311',
    customerSince: '2022-09-15',
  },
  {
    id: customerId('fernhollow-storage'),
    name: 'Fernhollow Self Storage',
    billingContactName: 'Ron Dembrowski',
    billingEmail: 'rond@example.com',
    billingPhone: '(612) 555-0116',
    status: 'active',
    type: 'commercial',
    terms: 'net_60',
    invoiceDeliveryMethod: 'email',
    billingAddressLine1: '7700 Quarry Rd',
    billingCity: 'Larkhaven',
    billingState: 'MN',
    billingPostalCode: '55369',
    customerSince: '2019-11-01',
  },
  {
    // Government is its own type because it drives tax exemption and slower terms, not because
    // the UI wanted a third label — hence the certificate number, which customers.ts refuses to
    // accept on a residential row.
    id: customerId('larkhaven-public-works'),
    name: 'Larkhaven Township — Public Works',
    billingContactName: 'Accounts Payable',
    billingEmail: 'ap@example.com',
    billingPhone: '(612) 555-0100',
    status: 'active',
    type: 'government',
    terms: 'net_60',
    invoiceDeliveryMethod: 'email',
    billingAddressLine1: '1 Civic Center Dr',
    billingCity: 'Larkhaven',
    billingState: 'MN',
    billingPostalCode: '55369',
    taxExemptCertificate: 'IN-ST-105-0042871',
    customerSince: '2023-01-09',
  },
  {
    // Inactive rather than deleted: they left after the 2025 season, and their completed-visit
    // history is still a financial record.
    id: customerId('nordgren-trust'),
    name: 'Nordgren Family Trust',
    billingContactName: 'Elise Nordgren',
    billingEmail: 'enordgren@example.com',
    status: 'inactive',
    type: 'residential',
    terms: 'net_30',
    invoiceDeliveryMethod: 'email',
    customerSince: '2018-05-21',
  },
]

// ---------------------------------------------------------------------------------------------
// Properties. EVERY PLACE HERE IS FICTIONAL, and that is a legal requirement rather than a style
// choice: this data is public on the demo and in the repository, and an earlier version used real
// Maple Grove homes beside invented occupants, gate codes and "she works nights". The towns
// (Larkhaven, Fernhollow, Owlsbrook) and streets are invented, phone numbers sit in the 555-0100–0199
// range reserved for fiction, and organisations carry the fictional town in their names.
//
// THE COORDINATES ARE OPEN WATER in mid Lake Superior, every one checked against the Census
// geographies API (2020 block 270319900000001: Cook County, MN, water-only, zero land area). A
// fictional address beside a real-house coordinate anonymises nothing — the crew screen's map link
// opens the coordinate, not the address. The cluster was moved as one rigid shape, so every
// drive-time distance between stops is unchanged. Any coordinate added here must be checked the same
// way; a pin on land is a pin on someone's property.
//
// They carry geocode_source 'manual' — the seed must NOT call the Census Geocoder. Geocoding once at
// creation is the production path; a seed that hit a public API on every run would be both slow
// and a bad citizen, and the properties_geocode_complete check means lat/lng/at/source move as
// one unit either way.
// ---------------------------------------------------------------------------------------------

const GEOCODED_AT = new Date('2026-03-01T15:22:00Z')

type PropertySpec = {
  key: string
  customer: CustomerKey
  label?: string
  addressLine1: string
  addressLine2?: string
  city: string
  postalCode: string
  latitude: string
  longitude: string
  type: PropertyRow['type']
  turfAreaSqft?: number
  estimatedServiceMinutes?: number
  routeSortOrder: number
  crewNotes?: string
  gateDetails?: string
  obstacles?: string
  slopeNotes?: string
  parkingNotes?: string
  requiresAccessCode?: boolean
  hasAnimalWarning?: boolean
  isNoSalt?: boolean
  /** TURF-028 (a). Only valid with `isNoSalt` — `properties_no_salt_alternative_needs_flag`. */
  noSaltAlternative?: 'none' | 'sand_or_grit_ok' | 'pet_safe_deicer_ok' | 'customer_supplies_own'
  /** TURF-037. Where snow may not be piled; absent means no restriction. */
  snowPileRestrictions?: string
  isActive?: boolean
}

// Standing crew notes on well over half of these (TURF-002 / the ticket's 50% criterion). They
// are the laminated card in the truck, so they read the way a foreman writes them.
const propertySpecs: PropertySpec[] = [
  {
    key: 'hollen-ridgeway',
    customer: 'hollen',
    addressLine1: '1418 Kestrel Ridge Ln',
    city: 'Larkhaven',
    postalCode: '55369',
    latitude: '47.551724',
    longitude: '-89.914705',
    type: 'residential',
    turfAreaSqft: 8400,
    estimatedServiceMinutes: 45,
    routeSortOrder: 10,
    crewNotes:
      'Gate code 4417# on the side panel, NOT the keypad by the garage.\nTwo shepherds — they are friendly but they will follow the mower. Put them inside before you start.\nShe works nights; no blowers before 9am.',
    gateDetails: 'Side gate, keypad on the fence post. Code 4417#.',
    hasAnimalWarning: true,
    requiresAccessCode: true,
  },
  {
    key: 'petrosky-fallbrook',
    customer: 'petrosky',
    addressLine1: '1530 Thistledown Ct',
    city: 'Larkhaven',
    postalCode: '55369',
    latitude: '47.552401',
    longitude: '-89.923015',
    type: 'residential',
    turfAreaSqft: 12600,
    estimatedServiceMinutes: 55,
    routeSortOrder: 20,
    crewNotes:
      'Septic lids in the back yard, roughly 8 ft off the deck — do not run the 60" over them, they have cracked one before.\nTrampoline moves around; drag it, do not trim around it.',
    obstacles: 'Two septic lids behind the deck. Trampoline.',
    // TURF-037's visible reader: a snow account with a septic field, which is the case the ticket
    // leads with. The same lids the mowing note warns about, a different failure — compaction and
    // frost damage nobody sees until spring.
    snowPileRestrictions:
      'Nothing on the back lawn — the septic field is behind the deck.\nNot against the garage door; push the apron pile to the left of the drive.\nReflector stakes mark the edge of the drive on the right. Do not shear them off.',
  },
  {
    key: 'cofield-birch-hollow',
    customer: 'cofield',
    addressLine1: '2207 Birch Hollow Way',
    city: 'Larkhaven',
    postalCode: '55311',
    latitude: '47.521032',
    longitude: '-89.947887',
    type: 'residential',
    turfAreaSqft: 6900,
    estimatedServiceMinutes: 35,
    routeSortOrder: 30,
    slopeNotes: 'Back slope to the retention pond is steeper than it looks. Walk-behind only.',
    isNoSalt: true,
    // The prose here ALREADY said "there is a bucket in the garage" — this column is that fact made
    // queryable and put in front of the driver instead of three lines into a note (TURF-028 (a)).
    // The free text keeps carrying the *why*, which is what the office needs and the enum cannot hold.
    noSaltAlternative: 'customer_supplies_own',
    crewNotes:
      'NO SALT anywhere on this property — she replanted the whole front bed after last winter and will drop us over it. Sand the walk instead, there is a bucket in the garage.',
  },
  {
    key: 'boyce-kestrel',
    customer: 'boyce',
    addressLine1: '86 Wrenfield Ct',
    city: 'Fernhollow',
    postalCode: '55446',
    latitude: '47.459492',
    longitude: '-89.911660',
    type: 'residential',
    turfAreaSqft: 9800,
    estimatedServiceMinutes: 50,
    routeSortOrder: 40,
    // Still in service: a hold is a pause, and he has a stop on today's route (TURF-086).
    crewNotes: 'Account is on hold for non-payment. Do not service — call the office first.',
  },
  {
    key: 'raghunathan-arden',
    customer: 'raghunathan',
    addressLine1: '411 Arden Pl',
    city: 'Fernhollow',
    postalCode: '55446',
    latitude: '47.453875',
    longitude: '-89.918746',
    type: 'residential',
    turfAreaSqft: 5200,
    estimatedServiceMinutes: 30,
    routeSortOrder: 50,
    parkingNotes: 'Do not block the neighbour at 2209 — park on the street, nose east.',
  },
  {
    key: 'ridgeline-clubhouse',
    customer: 'ridgeline-hoa',
    label: 'Clubhouse & pool area',
    addressLine1: '300 Ridgeline Commons Dr',
    city: 'Larkhaven',
    postalCode: '55369',
    latitude: '47.552684',
    longitude: '-89.879321',
    type: 'commercial',
    turfAreaSqft: 41000,
    estimatedServiceMinutes: 130,
    routeSortOrder: 60,
    crewNotes:
      'Pool gate code 2290*. Trash enclosure is ours to blow out, the dumpster company will not do it.\nBoard meets Tuesday evenings — be off the property by 5pm on Tuesdays.',
    gateDetails: 'Pool gate keypad, code 2290*.',
    requiresAccessCode: true,
    parkingNotes: 'Trailer fits in the two end spots by the mail kiosk. Nowhere else.',
  },
  {
    key: 'ridgeline-entry',
    customer: 'ridgeline-hoa',
    label: 'Main entry & monument beds',
    addressLine1: '100 Ridgeline Commons Dr',
    city: 'Larkhaven',
    postalCode: '55369',
    latitude: '47.552788',
    longitude: '-89.879202',
    type: 'commercial',
    turfAreaSqft: 7800,
    estimatedServiceMinutes: 45,
    routeSortOrder: 61,
    // A GATE CODE ON A STOP THAT IS STILL SCHEDULED, and the reason it is here: TURF-028 (c) puts
    // flags on the route row, and flags are suppressed on rows that are complete, skipped or held.
    // Every other flagged stop on today's seeded route is already closed out, so without this one the
    // feature was correct, tested, and rendered nowhere a human clicking through would ever see it —
    // the same trap the suspended-account hold fell into (roadmap, Slice 2).
    requiresAccessCode: true,
    gateDetails: 'Maintenance gate off the service drive — code 6120#, then hold the bar to latch.',
    crewNotes: 'Irrigation heads are shallow along the monument. Trim, do not edge.',
  },
  {
    key: 'ridgeline-detention',
    customer: 'ridgeline-hoa',
    label: 'Detention basin (north)',
    addressLine1: '480 Ridgeline Commons Dr',
    city: 'Larkhaven',
    postalCode: '55369',
    latitude: '47.553293',
    longitude: '-89.878885',
    type: 'commercial',
    turfAreaSqft: 26000,
    estimatedServiceMinutes: 70,
    routeSortOrder: 62,
    slopeNotes:
      'Basin sides are about 3:1. Nothing ride-on below the high-water mark after rain — we buried a mower there in 2024.',
  },
  {
    key: 'dental-larkhaven-pkwy',
    customer: 'larkhaven-dental',
    label: 'Larkhaven Pkwy office',
    addressLine1: '5100 Larkhaven Pkwy',
    city: 'Larkhaven',
    postalCode: '55311',
    latitude: '47.528973',
    longitude: '-89.898423',
    type: 'commercial',
    turfAreaSqft: 9100,
    estimatedServiceMinutes: 50,
    routeSortOrder: 70,
    crewNotes:
      'Patients arrive from 7am. Mow the front before 7 or after 4, never in between.\nSnow: walks and the ADA ramp FIRST, lot second. Their ramp is the whole liability exposure here.',
    parkingNotes: 'Back row by the dumpster only. Front lot is patients.',
  },
  {
    key: 'dental-market-sq',
    customer: 'larkhaven-dental',
    label: 'Market Sq satellite',
    addressLine1: '880 Market Sq',
    addressLine2: 'Suite B',
    city: 'Fernhollow',
    postalCode: '55369',
    latitude: '47.518093',
    longitude: '-89.868230',
    type: 'commercial',
    turfAreaSqft: 4300,
    estimatedServiceMinutes: 30,
    routeSortOrder: 71,
  },
  {
    key: 'storage-quarry-rd',
    customer: 'fernhollow-storage',
    label: 'Quarry Rd facility',
    addressLine1: '7700 Quarry Rd',
    city: 'Larkhaven',
    postalCode: '55369',
    latitude: '47.542366',
    longitude: '-89.903068',
    type: 'industrial',
    turfAreaSqft: 18500,
    estimatedServiceMinutes: 75,
    routeSortOrder: 80,
    crewNotes:
      'Gate code 8802, changes every January — check the office sheet before you drive out.\nWatch for tenants backing trailers out of the drive aisles. Salt heavy at the office door, it is a north face and it glazes.',
    gateDetails: 'Rolling gate at the drive, keypad code 8802.',
    requiresAccessCode: true,
  },
  {
    key: 'storage-old-mill',
    customer: 'fernhollow-storage',
    label: 'Old Mill Rd facility',
    addressLine1: '19200 Old Mill Rd',
    city: 'Larkhaven',
    postalCode: '55369',
    latitude: '47.584264',
    longitude: '-89.949327',
    type: 'industrial',
    turfAreaSqft: 22000,
    estimatedServiceMinutes: 85,
    routeSortOrder: 81,
    obstacles: 'Fence line has 40+ posts. Budget the string trimmer time honestly.',
  },
  {
    key: 'township-heron-fields',
    customer: 'larkhaven-public-works',
    label: 'Heron Fields — turf areas',
    addressLine1: '2900 Heron Fields Rd',
    city: 'Larkhaven',
    postalCode: '55369',
    latitude: '47.592391',
    longitude: '-89.873768',
    type: 'municipal',
    turfAreaSqft: 96000,
    estimatedServiceMinutes: 210,
    routeSortOrder: 90,
    crewNotes:
      'Ball diamonds are the parks department, not us. We do the perimeter turf and the two lots only.\nAnything under the shelters gets picked up by hand before mowing — league nights leave a mess and the mower will fling it.',
    parkingNotes: 'Maintenance drive off the north lot. Gate is unlocked 6am–8pm.',
  },
  {
    key: 'township-hall',
    customer: 'larkhaven-public-works',
    label: 'Township hall grounds',
    addressLine1: '1 Civic Center Dr',
    city: 'Larkhaven',
    postalCode: '55369',
    latitude: '47.530642',
    longitude: '-89.886472',
    type: 'municipal',
    turfAreaSqft: 14200,
    estimatedServiceMinutes: 60,
    routeSortOrder: 91,
    crewNotes: 'Snow: the two entrances and the ADA spaces are cleared before 6:30am, no exceptions. That is in the contract.',
  },
  {
    key: 'nordgren-shelbourne',
    customer: 'nordgren-trust',
    addressLine1: '1902 Shelbourne Rd',
    city: 'Fernhollow',
    postalCode: '55441',
    latitude: '47.455976',
    longitude: '-89.867287',
    type: 'residential',
    turfAreaSqft: 15400,
    estimatedServiceMinutes: 65,
    routeSortOrder: 100,
    isActive: false,
    crewNotes: 'Account closed after the 2025 season. History only.',
  },
  {
    // A property that legitimately failed to geocode: rural route, new construction. The
    // properties_geocode_complete check means all four geo columns stay null together, and the
    // map view's partial index simply never sees this row. Worth having in the demo so the
    // "no pin" path is exercised rather than discovered in production.
    key: 'raghunathan-owlsbrook',
    customer: 'raghunathan',
    label: 'Owlsbrook lot (new build)',
    addressLine1: '20 Fletcher Ln',
    city: 'Owlsbrook',
    postalCode: '55374',
    latitude: '',
    longitude: '',
    type: 'residential',
    turfAreaSqft: 31000,
    estimatedServiceMinutes: 90,
    routeSortOrder: 110,
    crewNotes: 'Address does not geocode — no pin on the map. Turn at the green barn, second drive.',
  },
]

export function propertyId(key: string): string {
  return seedId('property', key)
}

export const propertyRows: PropertyRow[] = propertySpecs.map((spec) => {
  const hasCoordinates = spec.latitude !== '' && spec.longitude !== ''
  return {
    id: propertyId(spec.key),
    customerId: customerId(spec.customer),
    label: spec.label ?? null,
    addressLine1: spec.addressLine1,
    addressLine2: spec.addressLine2 ?? null,
    city: spec.city,
    state: 'MN',
    postalCode: spec.postalCode,
    latitude: hasCoordinates ? spec.latitude : null,
    longitude: hasCoordinates ? spec.longitude : null,
    geocodedAt: hasCoordinates ? GEOCODED_AT : null,
    geocodeSource: hasCoordinates ? 'manual' : null,
    type: spec.type,
    turfAreaSqft: spec.turfAreaSqft ?? null,
    estimatedServiceMinutes: spec.estimatedServiceMinutes ?? null,
    gateDetails: spec.gateDetails ?? null,
    obstacles: spec.obstacles ?? null,
    slopeNotes: spec.slopeNotes ?? null,
    parkingNotes: spec.parkingNotes ?? null,
    crewNotes: spec.crewNotes ?? null,
    requiresAccessCode: spec.requiresAccessCode ?? false,
    hasAnimalWarning: spec.hasAnimalWarning ?? false,
    isNoSalt: spec.isNoSalt ?? false,
    noSaltAlternative: spec.noSaltAlternative ?? 'none',
    snowPileRestrictions: spec.snowPileRestrictions ?? null,
    routeSortOrder: spec.routeSortOrder,
    isActive: spec.isActive ?? true,
  }
})

// ---------------------------------------------------------------------------------------------
// Visits.
//
// REVENUE IS CALIBRATED TO LABOR HOURS ON PURPOSE. This dataset is what the job-costing analysis
// will be demoed against, and a $40 mow recorded at four hours makes the feature look broken
// rather than making the data look bad. Residential mowing lands ~$50–75 for 35–60 minutes;
// commercial and municipal are larger jobs at proportionally larger tickets; snow per-push
// residential is ~$55–75 and commercial ~$185–425.
// ---------------------------------------------------------------------------------------------

const visitAccumulator: SeededVisit[] = []
const photoAccumulator: PhotoRow[] = []
const assistAccumulator: AssistRow[] = []

type CompleteSpec = {
  key: string
  property: string
  division: string
  serviceType: VisitRow['serviceType']
  date: string
  crew: string
  crewSize: number
  /** Business-local wall clock, e.g. '09:12'. Never a UTC literal. */
  startsAt: `${number}:${number}`
  minutes: number
  /** A dollar string. Null only where the contract genuinely bills elsewhere. */
  revenue: string | null
  equipment: string
  crewNote?: string
  /** Inches cleared ON THIS PASS, never the storm total. */
  accumulationInches?: string
  materialsUsed?: string
  materialsBilled?: string
  /** Why something that melts went down where it was refused (TURF-028 (d)). A business fact. */
  noSaltExceptionReason?: string
}

function addComplete(spec: CompleteSpec): string {
  const id = seedId('visit', spec.key)
  const arrivalAt = businessInstant(spec.date, spec.startsAt)
  const departureAt = plusMinutes(arrivalAt, spec.minutes)

  visitAccumulator.push({
    id,
    propertyId: propertyId(spec.property),
    divisionId: spec.division,
    serviceType: spec.serviceType,
    scheduledDate: spec.date,
    status: 'complete',
    crewId: crewIdFor(spec.crew),
    assignedCrew: spec.crew,
    arrivalAt,
    // Manual today; geofenced capture (Slice 4) writes these same columns with 'geofence'.
    arrivalSource: 'manual',
    departureAt,
    departureSource: 'manual',
    laborHours: laborHours(spec.minutes, spec.crewSize),
    // The column TURF-020 added, fed by the SAME `spec.crewSize` that produced `laborHours` one
    // line above. That is the point: the seed always knew the crew size and had nowhere to put it,
    // so the two now reconcile by construction rather than by coincidence, and
    // `visits_labor_hours_reconcile` verifies it on every insert.
    crewSize: spec.crewSize,
    equipmentUsed: spec.equipment,
    revenueMicros: spec.revenue === null ? null : dollars(spec.revenue),
    // labor_cost_micros is deliberately NOT seeded: it needs per-worker pay rates that do not
    // exist yet, and a made-up figure would flow straight into a profitability screen.
    // materials_cost_micros is likewise NOT seeded — read its column comment: it is an
    // office-computed estimate (quantity x the season's unit cost), and inventing one here
    // would fabricate the very variance the Slice 6 report is supposed to expose.
    accumulationInches: spec.accumulationInches ?? null,
    materialsUsed: spec.materialsUsed ?? null,
    noSaltExceptionReason: spec.noSaltExceptionReason ?? null,
    // Always null, and written out: the seed names nobody (TURF-069), and the nightly reset only puts
    // back columns a seed row mentions, so leaving this out would keep a visitor's text.
    whoWasHere: null,
    materialsBilledMicros: spec.materialsBilled === undefined ? null : dollars(spec.materialsBilled),
    crewNote: spec.crewNote ?? null,
    completedAt: departureAt,
  })

  return id
}

type ScheduledSpec = {
  key: string
  property: string
  division: string
  serviceType: VisitRow['serviceType']
  date: string
  crew: string
  crewNote?: string
}

function addScheduled(spec: ScheduledSpec): string {
  const id = seedId('visit', spec.key)
  visitAccumulator.push({
    id,
    propertyId: propertyId(spec.property),
    divisionId: spec.division,
    serviceType: spec.serviceType,
    scheduledDate: spec.date,
    status: 'scheduled',
    crewId: crewIdFor(spec.crew),
    assignedCrew: spec.crew,
    crewNote: spec.crewNote ?? null,
  })
  return id
}

type SkippedSpec = {
  key: string
  property: string
  division: string
  serviceType: VisitRow['serviceType']
  date: string
  crew: string
  reason: NonNullable<VisitRow['skipReason']>
  isBillable: boolean
  note: string
  rescheduledToVisitId?: string
}

function addSkipped(spec: SkippedSpec): string {
  const id = seedId('visit', spec.key)
  visitAccumulator.push({
    id,
    propertyId: propertyId(spec.property),
    divisionId: spec.division,
    serviceType: spec.serviceType,
    scheduledDate: spec.date,
    status: 'skipped',
    crewId: crewIdFor(spec.crew),
    assignedCrew: spec.crew,
    skipReason: spec.reason,
    skipNote: spec.note,
    isBillable: spec.isBillable,
    rescheduledToVisitId: spec.rescheduledToVisitId ?? null,
  })
  return id
}

function addPhoto(spec: {
  key: string
  visitId: string
  storageKey: string
  caption: string
  takenAt: Date
  byteSize: number
}): void {
  photoAccumulator.push({
    id: seedId('photo', spec.key),
    visitId: spec.visitId,
    uploaderUserId: USER_CREW,
    source: 'crew',
    // A crew photo is a service record and is never in moderation — the
    // photos_only_customer_photos_moderated check enforces exactly this.
    moderationStatus: 'approved',
    storageKey: spec.storageKey,
    contentType: 'image/jpeg',
    byteSize: spec.byteSize,
    caption: spec.caption,
    takenAt: spec.takenAt,
    uploadedAt: plusMinutes(spec.takenAt, 4),
  })
}

// --- Marge Hollen, 1418 Kestrel Ridge: the deep-history property -------------------------------------
//
// OVER 25 non-deleted visits on ONE property, deliberately. getPropertyActivityThread caps the
// thread at ACTIVITY_THREAD_LIMIT = 25, and getPropertyRecord offers "Load earlier activity"
// only when the page comes back full. Without a property past that line the affordance can never
// render, and its unit test would have no real-world analogue.

/**
 * Marge Hollen's weekly mow — 21 weeks ENDING ON TODAY, counted backwards.
 *
 * It was `weeklyFrom('2026-04-03', 21)`, a fixed Friday cadence that happened to end on the day
 * TODAY used to be hardcoded to. Once TODAY became clock-derived, the two drifted apart: the
 * cadence still ended on a Friday while TODAY moved to Saturday, so the longest-running account in
 * the demo had no visit on the current route and `e2e/board.spec.ts` lost the row it asserts on.
 *
 * Anchoring the END to TODAY keeps both properties that matter — a genuine 21-week weekly rhythm
 * with a rain-delay chain in the middle, AND a stop on the day someone actually opens the app. The
 * weekday drifts with the clock, which is honest: a weekly mow moves when a crew catches up after
 * rain, and `HOLLEN_RAIN_DATE` below is that story already.
 */
const HOLLEN_MOW_DATES = weeklyFrom(addDays(MOW_CADENCE_END, -7 * 20), 21)
/**
 * The rained-out week — DERIVED FROM THE CADENCE, not a literal, because line ~805 matches it by
 * EQUALITY against a date in `HOLLEN_MOW_DATES`. A hardcoded '2026-06-19' silently stops matching
 * the moment the cadence shifts, and the failure is invisible: no error, the loop simply never
 * takes the rain branch, and the rain-delay chain — the most domain-literate thing on the property
 * screen, and what `e2e/screens.spec.ts` asserts — quietly disappears from the demo.
 *
 * Week 11 of 21 keeps it mid-season, with completed mows on both sides of it.
 */
const HOLLEN_RAIN_DATE = HOLLEN_MOW_DATES[10] ?? HOLLEN_MOW_DATES[0]!

// The rain-delay chain: skipped Friday, mowed the following Monday. The FK points at the
// replacement visit, not at a bare date, so the chain is traceable.
/**
 * The makeup visit, ANCHORED TO THE RAIN DATE rather than hardcoded.
 *
 * IT WAS `date: '2026-06-22'`, and that was a dated time bomb. `HOLLEN_RAIN_DATE` drifts with `TODAY`
 * (it is an element of a cadence anchored to the seed run), so a fixed makeup date walks backwards
 * relative to the skip it is supposed to follow. Computed forward from a seed run on 2026-08-25:
 *
 *   seed 2026-08-25 -> rain 2026-06-16, makeup 2026-06-22   ok
 *   seed 2026-08-31 -> rain 2026-06-22, makeup 2026-06-22   the skip and its own makeup on ONE day
 *   seed 2026-09-01 -> rain 2026-06-23, makeup 2026-06-22   MAKEUP PRECEDES THE SKIP
 *
 * So within a week of being written the demo would render "skipped Jun 23, rescheduled to Jun 22" — the
 * most domain-literate feature on the screen, running backwards, on the deployment a hiring manager
 * sees. No test caught it: the e2e only asserts that *a* reschedule link exists, not that its date is
 * after the original's.
 *
 * +4 days keeps the story true — rained out on a Tuesday, back on Saturday — and it is the same
 * derive-don't-hardcode rule the `HOLLEN_RAIN_DATE` comment above already argues for. The `key` is
 * derived too, or a re-seed after the date shifts would leave the old makeup behind under its own id.
 */
// Exported so e2e can assert the reschedule chain against the DERIVED date rather than a literal
// (TURF-046): a hardcoded 'Jun 20, 2026' here is the same time bomb the derivation just removed.
export const HOLLEN_MAKEUP_DATE = addDays(HOLLEN_RAIN_DATE, 4)

const hollenMakeupId = addComplete({
  key: `hollen-mow-makeup-${HOLLEN_MAKEUP_DATE}`,
  property: 'hollen-ridgeway',
  division: DIVISION_LAWNCARE,
  serviceType: 'mowing',
  date: HOLLEN_MAKEUP_DATE,
  crew: CREW_A,
  crewSize: 2,
  startsAt: '09:20',
  minutes: 58,
  revenue: '62.00',
  equipment: '52" Toro, Stihl trimmer, backpack blower',
  crewNote: 'Makeup for Friday rain-out. Grass was long, took an extra pass.',
})

for (const date of HOLLEN_MOW_DATES) {
  if (date === HOLLEN_RAIN_DATE) {
    addSkipped({
      key: `hollen-mow-${date}`,
      property: 'hollen-ridgeway',
      division: DIVISION_LAWNCARE,
      serviceType: 'mowing',
      date,
      crew: CREW_A,
      reason: 'rain',
      isBillable: false,
      note: '1.4" overnight, standing water in the back. Rescheduled to Monday.',
      rescheduledToVisitId: hollenMakeupId,
    })
    continue
  }

  // Time and price drift a little across the season the way they actually do: spring flush is
  // slower, August is faster and drier. Not random — a re-run must produce identical rows.
  const week = HOLLEN_MOW_DATES.indexOf(date)
  const minutes = week < 6 ? 52 : week < 14 ? 46 : 41
  const revenue = week < 6 ? '58.00' : '52.00'

  addComplete({
    key: `hollen-mow-${date}`,
    property: 'hollen-ridgeway',
    division: DIVISION_LAWNCARE,
    serviceType: 'mowing',
    date,
    crew: CREW_A,
    crewSize: 2,
    startsAt: '09:10',
    minutes,
    revenue,
    equipment: '52" Toro, Stihl trimmer, backpack blower',
    ...(week === 0 ? { crewNote: 'First mow of the season. Dogs were out, put them in.' } : {}),
  })
}

const hollenSpringCleanupId = addComplete({
  key: 'hollen-cleanup-spring-2026-03-27',
  property: 'hollen-ridgeway',
  division: DIVISION_LANDSCAPE,
  serviceType: 'cleanup_spring',
  date: '2026-03-27',
  crew: CREW_A,
  crewSize: 3,
  startsAt: '08:05',
  minutes: 175,
  revenue: '385.00',
  equipment: 'Dump trailer, 2x backpack blower, hand tools',
  crewNote: 'Beds edged and remulched. Hauled 4 yards of leaf litter.',
  materialsUsed: '3 yd shredded hardwood mulch',
  materialsBilled: '165.00',
})

addComplete({
  key: 'hollen-cleanup-fall-2025-11-07',
  property: 'hollen-ridgeway',
  division: DIVISION_LANDSCAPE,
  serviceType: 'cleanup_fall',
  date: '2025-11-07',
  crew: CREW_A,
  crewSize: 3,
  startsAt: '08:15',
  minutes: 160,
  revenue: '340.00',
  equipment: 'Dump trailer, leaf loader, 2x backpack blower',
})

// Snow, Dec–Feb only. The Jan 13 storm is a MULTI-PUSH event: 11pm, 3am, and 7am, recorded as
// 2.0 / 3.0 / 2.0 inches cleared PER PASS. Recording 7/7/7 (the storm total) would put all three
// pushes in the top tier of a per-inch contract — several hundred dollars per account.
addComplete({
  key: 'hollen-snow-2026-01-13-a',
  property: 'hollen-ridgeway',
  division: DIVISION_SNOW,
  serviceType: 'snow',
  date: '2026-01-13',
  crew: CREW_B,
  crewSize: 1,
  startsAt: '23:05',
  minutes: 22,
  revenue: '55.00',
  equipment: '8\' straight blade, F-250',
  accumulationInches: '2.0',
  crewNote: 'First pass of the storm. Still coming down hard.',
})
addComplete({
  key: 'hollen-snow-2026-01-14-b',
  property: 'hollen-ridgeway',
  division: DIVISION_SNOW,
  serviceType: 'snow',
  date: '2026-01-14',
  crew: CREW_B,
  crewSize: 1,
  startsAt: '03:10',
  minutes: 26,
  revenue: '55.00',
  equipment: '8\' straight blade, F-250',
  accumulationInches: '3.0',
  materialsUsed: '1 bag treated salt at the walk',
  materialsBilled: '18.00',
})
addComplete({
  key: 'hollen-snow-2026-01-14-c',
  property: 'hollen-ridgeway',
  division: DIVISION_SNOW,
  serviceType: 'snow',
  date: '2026-01-14',
  crew: CREW_B,
  crewSize: 1,
  startsAt: '07:05',
  minutes: 24,
  revenue: '55.00',
  equipment: '8\' straight blade, F-250',
  accumulationInches: '2.0',
  crewNote: 'Cleanup pass, opened the mailbox and the apron.',
})

// A below-trigger night. Snow contracts activate around 2"; below that no billable event exists
// even though somebody drove out to look.
addSkipped({
  key: 'hollen-snow-2026-02-09',
  property: 'hollen-ridgeway',
  division: DIVISION_SNOW,
  serviceType: 'snow',
  date: '2026-02-09',
  crew: CREW_B,
  reason: 'snow_below_trigger',
  isBillable: false,
  note: 'Measured 1.1" at the drive. Below the 2" trigger, drove past.',
})

/**
 * HOLLEN'S NEXT MOW — next week, DERIVED from the cadence rather than a fixed date.
 *
 * IT WAS `date: '2026-08-28'`, hardcoded, and that broke the seed outright on 2026-08-28.
 * `HOLLEN_MOW_DATES` ends ON TODAY (line ~803), so once the clock reached the hardcoded date the
 * cadence loop generated `hollen-mow-2026-08-28` too — the same `key`, therefore the same
 * deterministic UUIDv5 id, therefore two rows with one primary key inside a single upsert. Postgres
 * rejects that with SQLSTATE 21000 ("cannot affect row a second time"), so the whole seed died and
 * the demo could not be re-seeded at all.
 *
 * Note the shape of the bug rather than just the fix: the literal was not wrong when written and
 * did not drift. **The moving date caught up with it.** A fixed date colliding with a derived
 * cadence is invisible until the one day it is not, which is the third instance of this class in
 * this file — see the `HOLLEN_RAIN_DATE` and `HOLLEN_MAKEUP_DATE` comments above, both of which
 * argue for exactly this rule.
 *
 * +7 from today keeps the story ("mowed this morning, back next week") and cannot collide: the
 * cadence never runs past TODAY.
 */
//
// IN SNOW SEASON there is no next mow, so the same key carries Hollen's spring cleanup instead: the
// next thing actually on the books. The key still spells TODAY + 7 because keys are identifiers, not
// dates (stale-ids.ts already purges it as the anchor moves), and it cannot collide with the cadence,
// which ends on Oct 31 in snow season.
const SPRING_CLEANUP_DATE = `${Number(TODAY.slice(0, 4)) + (Number(TODAY.slice(5, 7)) >= 11 ? 1 : 0)}-04-06`
addScheduled(
  seasonal(
    {
      key: `hollen-mow-${addDays(TODAY, 7)}`,
      property: 'hollen-ridgeway',
      division: DIVISION_LAWNCARE,
      serviceType: 'mowing',
      date: addDays(TODAY, 7),
      crew: CREW_A,
    },
    {
      key: `hollen-mow-${addDays(TODAY, 7)}`,
      property: 'hollen-ridgeway',
      division: DIVISION_LANDSCAPE,
      serviceType: 'cleanup_spring',
      date: SPRING_CLEANUP_DATE,
      crew: CREW_A,
      crewNote: 'Spring cleanup once the beds thaw. Check the reflector stakes came out of the lawn.',
    },
  ),
)

// --- Today's route ------------------------------------------------------------------------------
//
// The most important date in this file. Both crews get a full day: Crew A already partly worked
// (so /today shows completed stops, one in progress, and stops still ahead), Crew B is out on a
// commercial run. In the growing season the Hollen mow above is already on this date for Crew A.
//
// IN SNOW SEASON THE SAME STOPS ARE A PLOW NIGHT (see `IS_SNOW_SEASON`): an overnight storm, Crew A on
// the residential drives with a straight blade, Crew B on the commercial lots with the V-plow and
// spreader. Same keys, statuses and order; only the work changes. Inches are PER PASS, never the storm
// total, and per-push prices follow the ranges stated at the top of this section.

const RESIDENTIAL_PLOW = '8\' straight blade, F-250, shovel'
const COMMERCIAL_PLOW = '9\' V-plow, 2 yd V-box'

addComplete(
  seasonal(
    {
      key: 'raghunathan-mow-2026-08-21',
      property: 'raghunathan-arden',
      division: DIVISION_LAWNCARE,
      serviceType: 'mowing',
      date: TODAY,
      crew: CREW_A,
      crewSize: 2,
      startsAt: '07:35',
      minutes: 32,
      revenue: '48.00',
      equipment: '36" walk-behind, Stihl trimmer',
    },
    {
      key: 'raghunathan-mow-2026-08-21',
      property: 'raghunathan-arden',
      division: DIVISION_SNOW,
      serviceType: 'snow',
      date: TODAY,
      crew: CREW_A,
      crewSize: 1,
      startsAt: '04:15',
      minutes: 21,
      revenue: '55.00',
      equipment: RESIDENTIAL_PLOW,
      accumulationInches: '3.0',
      crewNote: 'Drive and walk. Mailbox dug out.',
    },
  ),
)

addComplete(
  seasonal(
    {
      key: 'petrosky-mow-2026-08-21',
      property: 'petrosky-fallbrook',
      division: DIVISION_LAWNCARE,
      serviceType: 'mowing',
      date: TODAY,
      crew: CREW_A,
      crewSize: 2,
      startsAt: '08:15',
      minutes: 49,
      revenue: '68.00',
      equipment: '52" Toro, Stihl trimmer, backpack blower',
      crewNote: 'Trampoline moved to the fence line, put it back after.',
    },
    {
      // The pile-restriction property (TURF-037), and the note says the crew followed it.
      key: 'petrosky-mow-2026-08-21',
      property: 'petrosky-fallbrook',
      division: DIVISION_SNOW,
      serviceType: 'snow',
      date: TODAY,
      crew: CREW_A,
      crewSize: 1,
      startsAt: '04:45',
      minutes: 29,
      revenue: '65.00',
      equipment: RESIDENTIAL_PLOW,
      accumulationInches: '3.5',
      materialsUsed: 'Treated salt · 1 bag at the front walk',
      materialsBilled: '18.00',
      crewNote: 'Apron pile pushed left of the drive, off the septic side. Stakes intact.',
    },
  ),
)

/**
 * WHICH TREATMENT ROUND A TWIN CITIES CREW IS ON, BY MONTH (TURF-076, from `green-thumb`).
 *
 * Crabgrass pre-emergent late Apr–mid May (soil ~50–55°F); grub preventive Jun–mid Jul; curative grub
 * control mid Aug–mid Sep, while grubs are small and near the surface; fall fertilizer and broadleaf
 * Sep–Oct, with a winterizer late Oct–early Nov before the ground freezes. Minnesota restricts lawn
 * phosphorus without a soil test, so the fertilizer lines say no-P. The fallback below is a late
 * winterizer, which is true into early November. From Nov 15 the seed is in snow season and these
 * stops are plow pushes instead (`IS_SNOW_SEASON`), so this never claims a crew fertilizes frozen
 * ground.
 */
function treatmentRoundFor(isoDate: string): {
  materials: string
  crewNote: string
  upcomingNote: string
} {
  const month = Number(isoDate.slice(5, 7))
  const day = Number(isoDate.slice(8, 10))
  if (month === 4 || (month === 5 && day <= 20)) {
    return {
      materials: 'Pre-emergent · 3 bags crabgrass preventer, front and back',
      crewNote: 'Crabgrass pre-emergent at labeled rate. Watered in. Walks blown off.',
      upcomingNote: 'Crabgrass pre-emergent.',
    }
  }
  if (month === 5 || month === 6 || (month === 7 && day <= 15)) {
    return {
      materials: 'Grub control · 2 bags preventive granular, front and back',
      crewNote: 'Preventive grub control, watered in per label. Japanese beetles on the lindens.',
      upcomingNote: 'Preventive grub control.',
    }
  }
  if ((month === 8 && day >= 10) || (month === 9 && day <= 15)) {
    return {
      materials: 'Grub control · 2 bags curative, front and back lawns',
      crewNote: 'Curative grub control, watered in per label. Grubs active in the back.',
      upcomingNote: 'Curative grub control.',
    }
  }
  if (month >= 7 && month <= 10) {
    return {
      materials: 'Fertilizer · 3 bags fall blend, no-P',
      crewNote: 'Fall fertilizer (no phosphorus) plus spot broadleaf. Watered in.',
      upcomingNote: 'Fall fertilizer and broadleaf.',
    }
  }
  return {
    materials: 'Fertilizer · 2 bags winterizer, no-P',
    crewNote: 'Late-season winterizer, no phosphorus. Ground not yet frozen.',
    upcomingNote: 'Late-season winterizer.',
  }
}

const TREATMENT_ROUND = treatmentRoundFor(TODAY)

// GRUB CONTROL, DONE THIS MORNING — the one stop on today's route that consumed MATERIALS.
//
// WHY A TREATMENT AND NOT A SNOW PUSH. The materials capture (TURF-028) renders only on a service type
// that consumes materials, and every seeded snow visit is Dec–Feb, so on any summer day the control was
// invisible — the trap this seed has hit four times now (the service hold, the access-code flag, the
// odometer prompt, the gap report). The fix could not be a snow push in late August, which would be a
// domain lie on a portfolio piece.
//
// THE ROUND FOLLOWS THE MONTH (TURF-076). This row was a late-August grub application, written when
// the operation was assumed to be in a different state. The seed is clock-derived, so it landed on whatever TODAY was, and in October a grub
// round is out of season. `treatmentRoundFor` picks what a Twin Cities crew actually applies in the
// month TODAY falls in (`green-thumb`, 2026-10-02), so the row stays true on any seed date.
//
// IT ALSO DEMONSTRATES THE FEATURE BETTER THAN SNOW WOULD, because it shows the capture is not
// snow-specific: a $105 application carrying $48 of materials is the same ~35% of the invoice that
// salt is on a push, which is the argument for capturing it at all.
//
// `serviceType: 'treatment'` under the LAWNCARE division, deliberately — there is no Treatment
// division and inventing one would be a data model change to serve a demo. `toFieldDivision` reads the
// division NAME, so this renders as lawncare on the crew screen, which is why the materials control
// gates on the SERVICE TYPE rather than the division.
addComplete(
  seasonal(
    {
      key: `hollen-treatment-${TODAY}`,
      property: 'hollen-ridgeway',
      division: DIVISION_LAWNCARE,
      serviceType: 'treatment',
      date: TODAY,
      crew: CREW_A,
      crewSize: 2,
      startsAt: '07:05',
      minutes: 44,
      revenue: '105.00',
      equipment: 'Scotts rotary spreader, re-entry flags',
      // What a crew actually writes: the preset's label, then the product and an approximate count,
      // not a measured weight — the shape the field control composes.
      materialsUsed: TREATMENT_ROUND.materials,
      materialsBilled: '48.00',
      crewNote: TREATMENT_ROUND.crewNote,
    },
    {
      // In snow season the completed materials record is a salted push: the same ~1/3 of the invoice.
      key: `hollen-treatment-${TODAY}`,
      property: 'hollen-ridgeway',
      division: DIVISION_SNOW,
      serviceType: 'snow',
      date: TODAY,
      crew: CREW_A,
      crewSize: 1,
      startsAt: '03:40',
      minutes: 24,
      revenue: '55.00',
      equipment: RESIDENTIAL_PLOW,
      accumulationInches: '3.0',
      materialsUsed: 'Treated salt · 1 bag at the walk and the steps',
      materialsBilled: '18.00',
      crewNote: 'First pass of the night. Still coming down.',
    },
  ),
)

// A TREATMENT STILL AHEAD TODAY, on the NO-SALT property — the stop where a crew can actually USE the
// materials capture rather than read a record of it.
//
// TWO SEEDED TREATMENTS, and the pair is deliberate because they demonstrate different halves. The
// completed Hollen application above shows the office what a finished materials record looks like; the
// crew control is gated to a workable stop (`scheduled` or `in_progress`, matching the crew-size
// stepper), because on a closed-out visit it is a field that can no longer reach anything. So without
// this row the CONTROL still rendered nowhere — which is the same "correct, tested, and invisible"
// trap one row up was meant to fix, half-fixed.
//
// ON COFIELD SPECIFICALLY, which is the no-salt property. Its `no_salt_alternative` is
// `customer_supplies_own`, so this stop is also the only place the no-salt comparison is reachable by
// clicking: `conflictsWithNoSalt` has nothing to fire on anywhere else in the seeded data. Note that
// no TREATMENT product trips it — a no-salt property has no opinion about grub control — so what this
// stop demonstrates is the restriction being STATED to the crew, not the warning firing. The warning
// itself is reachable only in snow season, and that is honest rather than convenient.
//
// Its note follows the same seasonal round as the Hollen application above.
//
// IN SNOW SEASON it is the cleanup pass on the same no-salt drive, and that is where the comparison
// above finally fires by clicking: pick a salt preset on this stop and the crew screen asks why.
addScheduled(
  seasonal(
    {
      key: `cofield-treatment-${TODAY}`,
      property: 'cofield-birch-hollow',
      division: DIVISION_LAWNCARE,
      serviceType: 'treatment',
      date: TODAY,
      crew: CREW_A,
      crewNote: `${TREATMENT_ROUND.upcomingNote} NO SALT property — check the flag before anything else goes down.`,
    },
    {
      key: `cofield-treatment-${TODAY}`,
      property: 'cofield-birch-hollow',
      division: DIVISION_SNOW,
      serviceType: 'snow',
      date: TODAY,
      crew: CREW_A,
      crewNote: 'Cleanup pass once it stops. NO SALT property — sand from the bucket in the garage.',
    },
  ),
)

// In progress right now — the office "who is on site" view needs a live row, and the crew screen
// needs an open visit to close out.
const cofieldTodayId = seedId('visit', 'cofield-mow-2026-08-21')
visitAccumulator.push({
  id: cofieldTodayId,
  propertyId: propertyId('cofield-birch-hollow'),
  divisionId: IS_SNOW_SEASON ? DIVISION_SNOW : DIVISION_LAWNCARE,
  serviceType: IS_SNOW_SEASON ? 'snow' : 'mowing',
  scheduledDate: TODAY,
  status: 'in_progress',
  crewId: crewIdFor(CREW_A),
  assignedCrew: CREW_A,
  arrivalAt: businessInstant(TODAY, IS_SNOW_SEASON ? '05:20' : '10:22'),
  arrivalSource: 'manual',
  equipmentUsed: IS_SNOW_SEASON ? RESIDENTIAL_PLOW : '36" walk-behind, Stihl trimmer',
})

addScheduled(
  seasonal(
    {
      key: 'dental-market-sq-mow-2026-08-21',
      property: 'dental-market-sq',
      division: DIVISION_LAWNCARE,
      serviceType: 'mowing',
      date: TODAY,
      crew: CREW_A,
    },
    {
      key: 'dental-market-sq-mow-2026-08-21',
      property: 'dental-market-sq',
      division: DIVISION_SNOW,
      serviceType: 'snow',
      date: TODAY,
      crew: CREW_A,
    },
  ),
)

addScheduled(
  seasonal(
    {
      key: 'ridgeline-entry-mow-2026-08-21',
      property: 'ridgeline-entry',
      division: DIVISION_LAWNCARE,
      serviceType: 'mowing',
      date: TODAY,
      crew: CREW_A,
      crewNote: 'Board meeting is Tuesday, not today — normal schedule.',
    },
    {
      key: 'ridgeline-entry-mow-2026-08-21',
      property: 'ridgeline-entry',
      division: DIVISION_SNOW,
      serviceType: 'snow',
      date: TODAY,
      crew: CREW_A,
      crewNote: 'Entry drive and the monument walk before 7am. Residents leave early.',
    },
  ),
)

// Crew B, commercial run. The clubhouse is the day's cross-crew help case.
const ridgelineClubhouseTodayId = addComplete(
  seasonal(
    {
      key: 'ridgeline-clubhouse-mow-2026-08-21',
      property: 'ridgeline-clubhouse',
      division: DIVISION_LAWNCARE,
      serviceType: 'mowing',
      date: TODAY,
      crew: CREW_B,
      crewSize: 3,
      startsAt: '07:20',
      minutes: 118,
      revenue: '395.00',
      equipment: '60" Scag, 52" Toro, 2x trimmer, blower',
      crewNote: 'Crew A came over after their Arden stop and took the pool surround.',
    },
    {
      // Still the day's cross-crew help case: Crew A's shovels on the walks while B plows the lot.
      key: 'ridgeline-clubhouse-mow-2026-08-21',
      property: 'ridgeline-clubhouse',
      division: DIVISION_SNOW,
      serviceType: 'snow',
      date: TODAY,
      crew: CREW_B,
      crewSize: 3,
      startsAt: '02:30',
      minutes: 105,
      revenue: '385.00',
      equipment: COMMERCIAL_PLOW,
      accumulationInches: '3.5',
      materialsUsed: 'Bulk salt · ~600 lb, lot and drive aisles',
      materialsBilled: '120.00',
      crewNote: 'Crew A came over after their Arden stop and shoveled the pool-house walks.',
    },
  ),
)

addComplete(
  seasonal(
    {
      key: 'storage-quarry-rd-mow-2026-08-21',
      property: 'storage-quarry-rd',
      division: DIVISION_LAWNCARE,
      serviceType: 'mowing',
      date: TODAY,
      crew: CREW_B,
      crewSize: 3,
      startsAt: '09:40',
      minutes: 71,
      revenue: '245.00',
      equipment: '60" Scag, 2x trimmer, blower',
    },
    {
      // Fernhollow Self Storage is a seasonal flat contract (see the January rows): a push bills nothing on its own.
      key: 'storage-quarry-rd-mow-2026-08-21',
      property: 'storage-quarry-rd',
      division: DIVISION_SNOW,
      serviceType: 'snow',
      date: TODAY,
      crew: CREW_B,
      crewSize: 2,
      startsAt: '04:25',
      minutes: 80,
      revenue: null,
      equipment: COMMERCIAL_PLOW,
      accumulationInches: '3.5',
      materialsUsed: 'Bulk salt · ~450 lb, drive aisles and the office door',
      crewNote: 'Seasonal flat contract — no per-push billing.',
    },
  ),
)

addScheduled(
  seasonal(
    {
      key: 'storage-old-mill-mow-2026-08-21',
      property: 'storage-old-mill',
      division: DIVISION_LAWNCARE,
      serviceType: 'mowing',
      date: TODAY,
      crew: CREW_B,
    },
    {
      key: 'storage-old-mill-mow-2026-08-21',
      property: 'storage-old-mill',
      division: DIVISION_SNOW,
      serviceType: 'snow',
      date: TODAY,
      crew: CREW_B,
      crewNote: 'Seasonal flat contract. Loading dock first, trucks at 6.',
    },
  ),
)

addScheduled(
  seasonal(
    {
      key: 'township-hall-mow-2026-08-21',
      property: 'township-hall',
      division: DIVISION_LAWNCARE,
      serviceType: 'mowing',
      date: TODAY,
      crew: CREW_B,
    },
    {
      key: 'township-hall-mow-2026-08-21',
      property: 'township-hall',
      division: DIVISION_SNOW,
      serviceType: 'snow',
      date: TODAY,
      crew: CREW_B,
      crewNote: 'Public lot and the accessible ramp before staff arrive.',
    },
  ),
)

// THE SUSPENDED-ACCOUNT STOP, on today's route on purpose.
//
// Slice 2's headline is that non-payment blocks work in the field, and the customer row for
// Harlan Boyce (status 'suspended', above) was added to make that demoable. It did not: his only
// visit was the 2026-06-26 CANCELED row further down, so the hold banner and the removed Start
// button could not appear anywhere in the running app. The feature was fully built and fully
// tested while being unreachable by anyone clicking through — which for a portfolio piece is most
// of its value gone, and for the owner is a rule they cannot see working.
//
// It must be `scheduled`, not canceled: the case worth showing is a crew ARRIVING at a stop they
// must not work — driveway, engine running, decision to make. A canceled visit is the office
// having already handled it, which demonstrates nothing about the field screen.
//
// Assigned to Crew A because Crew A's day is the one that renders completed stops, a live
// in-progress stop, and stops still ahead. The hold therefore appears in a realistic route rather
// than on an otherwise empty screen.
//
// Deliberately NOT rescheduled and NOT skipped. A suspended account's visit sitting on the
// schedule is exactly the real-world state: recurrence keeps generating visits from the agreement
// (CLAUDE.md § Domain rules) and nobody has pulled this one yet. That is the gap the block exists
// to cover.
addScheduled({
  key: 'boyce-kestrel-mow-2026-08-21',
  property: 'boyce-kestrel',
  division: IS_SNOW_SEASON ? DIVISION_SNOW : DIVISION_LAWNCARE,
  serviceType: IS_SNOW_SEASON ? 'snow' : 'mowing',
  date: TODAY,
  crew: CREW_A,
  // No mention of a balance, a dollar figure, or how far overdue the account is. The crew screen
  // strips money server-side (ADR-0013) and the hold's own copy is a literal, not interpolated
  // from the customer record — a note like "owes $840" here would smuggle the number past that
  // boundary through free text the crew CAN see.
  crewNote: 'Do not service — office is handling the account. Call if the customer is home.',
})

// --- Upcoming, behind today --------------------------------------------------------------------

addScheduled({
  key: 'township-heron-fields-mow-2026-08-24',
  property: 'township-heron-fields',
  division: DIVISION_LAWNCARE,
  serviceType: 'mowing',
  date: '2026-08-24',
  crew: CREW_B,
  crewNote: 'League played all weekend. Walk the shelters for trash first.',
})

addScheduled({
  key: 'ridgeline-detention-mow-2026-08-25',
  property: 'ridgeline-detention',
  division: DIVISION_LAWNCARE,
  serviceType: 'mowing',
  date: '2026-08-25',
  crew: CREW_B,
})

addScheduled({
  key: 'dental-larkhaven-pkwy-mow-2026-08-26',
  property: 'dental-larkhaven-pkwy',
  division: DIVISION_LAWNCARE,
  serviceType: 'mowing',
  date: '2026-08-26',
  crew: CREW_A,
  crewNote: 'Front lot before 7am — patients from 7.',
})

addScheduled({
  key: 'raghunathan-owlsbrook-landscape-2026-09-03',
  property: 'raghunathan-owlsbrook',
  division: DIVISION_LANDSCAPE,
  serviceType: 'landscape',
  date: '2026-09-03',
  crew: CREW_A,
  crewNote: 'New build, first grade and seed. Address does not map — green barn, second drive.',
})

// --- History across the rest of the book -------------------------------------------------------

addComplete({
  key: 'petrosky-mow-2026-08-14',
  property: 'petrosky-fallbrook',
  division: DIVISION_LAWNCARE,
  serviceType: 'mowing',
  date: '2026-08-14',
  crew: CREW_A,
  crewSize: 2,
  startsAt: '08:10',
  minutes: 51,
  revenue: '68.00',
  equipment: '52" Toro, Stihl trimmer, backpack blower',
})

addComplete({
  key: 'petrosky-mow-2026-08-07',
  property: 'petrosky-fallbrook',
  division: DIVISION_LAWNCARE,
  serviceType: 'mowing',
  date: '2026-08-07',
  crew: CREW_A,
  crewSize: 2,
  startsAt: '08:05',
  minutes: 54,
  revenue: '68.00',
  equipment: '52" Toro, Stihl trimmer, backpack blower',
})

addSkipped({
  key: 'petrosky-mow-2026-07-31',
  property: 'petrosky-fallbrook',
  division: DIVISION_LAWNCARE,
  serviceType: 'mowing',
  date: '2026-07-31',
  crew: CREW_A,
  reason: 'equipment_failure',
  isBillable: false,
  note: 'Spindle bearing let go on the 52" at the first stop. Whole afternoon pushed.',
})

const cofieldMakeupId = addComplete({
  key: 'cofield-mow-2026-07-06',
  property: 'cofield-birch-hollow',
  division: DIVISION_LAWNCARE,
  serviceType: 'mowing',
  date: '2026-07-06',
  crew: CREW_A,
  crewSize: 2,
  startsAt: '09:05',
  minutes: 38,
  revenue: '54.00',
  equipment: '36" walk-behind, Stihl trimmer',
})

addSkipped({
  key: 'cofield-mow-2026-07-03',
  property: 'cofield-birch-hollow',
  division: DIVISION_LAWNCARE,
  serviceType: 'mowing',
  date: '2026-07-03',
  crew: CREW_A,
  reason: 'gate_locked_no_access',
  // Billable: this one is the customer's error, not our scheduling. The check constraint only
  // forces `false` for rain / below-trigger / equipment failure / unsafe conditions.
  isBillable: true,
  note: 'Gate padlocked, code keypad bypassed. Called twice, no answer. Drive time billed.',
  rescheduledToVisitId: cofieldMakeupId,
})

addComplete({
  key: 'cofield-mow-2026-08-14',
  property: 'cofield-birch-hollow',
  division: DIVISION_LAWNCARE,
  serviceType: 'mowing',
  date: '2026-08-14',
  crew: CREW_A,
  crewSize: 2,
  startsAt: '10:15',
  minutes: 36,
  revenue: '54.00',
  equipment: '36" walk-behind, Stihl trimmer',
})

const heronFieldsJulyId = addComplete({
  key: 'township-heron-fields-mow-2026-07-20',
  property: 'township-heron-fields',
  division: DIVISION_LAWNCARE,
  serviceType: 'mowing',
  date: '2026-07-20',
  crew: CREW_B,
  crewSize: 3,
  startsAt: '06:35',
  minutes: 196,
  revenue: '640.00',
  equipment: '2x 60" Scag, 3x trimmer, blower',
  crewNote: 'Crew A finished their route early and brought a third mower over. Cut it by an hour.',
})

const heronFieldsAugustId = addComplete({
  key: 'township-heron-fields-mow-2026-08-10',
  property: 'township-heron-fields',
  division: DIVISION_LAWNCARE,
  serviceType: 'mowing',
  date: '2026-08-10',
  crew: CREW_B,
  crewSize: 3,
  startsAt: '06:30',
  minutes: 205,
  revenue: '640.00',
  equipment: '2x 60" Scag, 3x trimmer, blower',
})

addComplete({
  key: 'ridgeline-clubhouse-mow-2026-08-14',
  property: 'ridgeline-clubhouse',
  division: DIVISION_LAWNCARE,
  serviceType: 'mowing',
  date: '2026-08-14',
  crew: CREW_B,
  crewSize: 3,
  startsAt: '07:25',
  minutes: 124,
  revenue: '395.00',
  equipment: '60" Scag, 52" Toro, 2x trimmer, blower',
})

addComplete({
  key: 'ridgeline-detention-mow-2026-08-11',
  property: 'ridgeline-detention',
  division: DIVISION_LAWNCARE,
  serviceType: 'mowing',
  date: '2026-08-11',
  crew: CREW_B,
  crewSize: 2,
  startsAt: '13:10',
  minutes: 66,
  revenue: '215.00',
  equipment: '60" Scag, walk-behind for the slope, trimmer',
})

addSkipped({
  key: 'ridgeline-detention-mow-2026-08-04',
  property: 'ridgeline-detention',
  division: DIVISION_LAWNCARE,
  serviceType: 'mowing',
  date: '2026-08-04',
  crew: CREW_B,
  reason: 'unsafe_conditions',
  isBillable: false,
  note: 'Basin still holding water from the weekend. Slope was greasy — not putting a machine on it.',
})

addComplete({
  key: 'dental-larkhaven-pkwy-mow-2026-08-19',
  property: 'dental-larkhaven-pkwy',
  division: DIVISION_LAWNCARE,
  serviceType: 'mowing',
  date: '2026-08-19',
  crew: CREW_A,
  crewSize: 2,
  startsAt: '06:15',
  minutes: 44,
  revenue: '155.00',
  equipment: '36" walk-behind, trimmer, blower',
})

addComplete({
  key: 'dental-market-sq-mow-2026-08-12',
  property: 'dental-market-sq',
  division: DIVISION_LAWNCARE,
  serviceType: 'mowing',
  date: '2026-08-12',
  crew: CREW_A,
  crewSize: 2,
  startsAt: '06:20',
  minutes: 27,
  revenue: '95.00',
  equipment: '36" walk-behind, trimmer',
})

addComplete({
  key: 'storage-old-mill-mow-2026-08-14',
  property: 'storage-old-mill',
  division: DIVISION_LAWNCARE,
  serviceType: 'mowing',
  date: '2026-08-14',
  crew: CREW_B,
  crewSize: 3,
  startsAt: '11:05',
  minutes: 88,
  revenue: '285.00',
  equipment: '60" Scag, 2x trimmer, blower',
  crewNote: 'Fence line took the whole trimmer tank again. Worth quoting separately.',
})

addComplete({
  key: 'township-hall-mow-2026-08-14',
  property: 'township-hall',
  division: DIVISION_LAWNCARE,
  serviceType: 'mowing',
  date: '2026-08-14',
  crew: CREW_B,
  crewSize: 2,
  startsAt: '15:10',
  minutes: 58,
  revenue: '185.00',
  equipment: '52" Toro, trimmer, blower',
})

// Spring cleanups, late March into April.
addComplete({
  key: 'ridgeline-entry-cleanup-spring-2026-04-07',
  property: 'ridgeline-entry',
  division: DIVISION_LANDSCAPE,
  serviceType: 'cleanup_spring',
  date: '2026-04-07',
  crew: CREW_A,
  crewSize: 3,
  startsAt: '08:00',
  minutes: 240,
  revenue: '1450.00',
  equipment: 'Dump trailer, skid steer, hand tools',
  materialsUsed: '11 yd shredded hardwood mulch, 40 gal annuals',
  materialsBilled: '820.00',
})

addComplete({
  key: 'petrosky-cleanup-spring-2026-04-03',
  property: 'petrosky-fallbrook',
  division: DIVISION_LANDSCAPE,
  serviceType: 'cleanup_spring',
  date: '2026-04-03',
  crew: CREW_A,
  crewSize: 2,
  startsAt: '13:00',
  minutes: 145,
  revenue: '410.00',
  equipment: 'Dump trailer, backpack blower, hand tools',
})

// Fall cleanups, October into November.
addComplete({
  key: 'nordgren-cleanup-fall-2025-11-14',
  property: 'nordgren-shelbourne',
  division: DIVISION_LANDSCAPE,
  serviceType: 'cleanup_fall',
  date: '2025-11-14',
  crew: CREW_A,
  crewSize: 3,
  startsAt: '08:30',
  minutes: 205,
  revenue: '520.00',
  equipment: 'Dump trailer, leaf loader, 2x backpack blower',
  crewNote: 'Last service on this account. Left the beds clean.',
})

addComplete({
  key: 'cofield-cleanup-fall-2025-10-24',
  property: 'cofield-birch-hollow',
  division: DIVISION_LANDSCAPE,
  serviceType: 'cleanup_fall',
  date: '2025-10-24',
  crew: CREW_A,
  crewSize: 2,
  startsAt: '09:00',
  minutes: 110,
  revenue: '295.00',
  equipment: 'Dump trailer, backpack blower',
})

// Snow, Dec–Feb. Commercial pushes are larger tickets and materials are always in play.
addComplete({
  key: 'dental-larkhaven-pkwy-snow-2026-01-14',
  property: 'dental-larkhaven-pkwy',
  division: DIVISION_SNOW,
  serviceType: 'snow',
  date: '2026-01-14',
  crew: CREW_B,
  crewSize: 2,
  startsAt: '04:20',
  minutes: 62,
  revenue: '385.00',
  equipment: '9\' V-plow, walk-behind blower, 2 yd V-box',
  accumulationInches: '3.0',
  materialsUsed: '~350 lb bulk salt, lot and walks. ADA ramp done first.',
  materialsBilled: '145.00',
  crewNote: 'Ramp and both entrances cleared before the 6:30 contract time.',
})

addComplete({
  key: 'township-hall-snow-2026-01-14',
  property: 'township-hall',
  division: DIVISION_SNOW,
  serviceType: 'snow',
  date: '2026-01-14',
  crew: CREW_B,
  crewSize: 2,
  startsAt: '05:35',
  minutes: 74,
  revenue: '425.00',
  equipment: '9\' V-plow, walk-behind blower, 2 yd V-box',
  accumulationInches: '3.0',
  materialsUsed: '~420 lb bulk salt',
  materialsBilled: '175.00',
})

// THE NO-SALT EXCEPTION — the office worklist's reason for existing (TURF-028 (d)).
//
// A SECOND STORM AT THE SAME PROPERTY, three weeks after the compliant one below, and the pair is the
// whole point. On Jan 14 the crew sanded and spread nothing that melts: that is the rule being
// followed. On Feb 4 it was freezing rain, sand does nothing on glaze ice, and walking away from a
// sheet-ice walk to a front door is ALSO a liability — so they used the pet-safe de-icer and said why.
//
// WHY PET-SAFE AND NOT ROCK SALT, which matters for what this demonstrates. Cofield's
// `no_salt_alternative` is `customer_supplies_own`, so pet-safe de-icer is NOT permitted here — the
// customer keeps their own product in the garage. The exception is therefore real rather than a
// technicality, and it is the honest kind: a crew making a defensible safety call with the wrong bag
// because it was 4am and the garage was locked.
//
// IT CARRIES A REASON, deliberately, so the demo shows the GOOD path — a row the office can read
// before the customer calls. The unexplained case is reachable by clearing this one field, and
// `no-salt-exceptions.test.ts` covers it without needing a second seeded storm.
addComplete({
  key: 'cofield-snow-2026-02-04',
  property: 'cofield-birch-hollow',
  division: DIVISION_SNOW,
  serviceType: 'snow',
  date: '2026-02-04',
  crew: CREW_B,
  crewSize: 1,
  startsAt: '05:20',
  minutes: 26,
  revenue: '60.00',
  equipment: "8' straight blade, F-250",
  accumulationInches: '0.5',
  materialsUsed: 'Pet-safe de-icer · ~15 lb, front walk only',
  materialsBilled: '22.00',
  // A BUSINESS FACT: what the conditions were and what was done. Never a consent — a crew member
  // cannot bind a customer to accepting damage to their own beds (ADR-0016), so no "customer agreed",
  // no "acknowledged", no "override".
  noSaltExceptionReason:
    'Freezing rain, walk was glaze ice and sand did nothing. Garage was locked so her own product was not reachable. Kept it off the beds.',
  crewNote: 'Called the office at 5:40 to report the de-icer before she saw it.',
})

addComplete({
  key: 'cofield-snow-2026-01-14',
  property: 'cofield-birch-hollow',
  division: DIVISION_SNOW,
  serviceType: 'snow',
  date: '2026-01-14',
  crew: CREW_B,
  crewSize: 1,
  startsAt: '06:50',
  minutes: 21,
  revenue: '60.00',
  equipment: '8\' straight blade, F-250',
  accumulationInches: '3.0',
  // NO salt: properties.is_no_salt is true here, and salting a no-salt property is a liability
  // event, not a preference. Sand instead.
  materialsUsed: 'Sand on the front walk only — NO SALT property.',
})

// Fernhollow Self Storage is a SEASONAL FLAT contract: the season is billed once, so an individual push
// legitimately generates no separate revenue. revenue_micros null here means "billed elsewhere",
// which is why the column is nullable rather than defaulting to zero.
addComplete({
  key: 'storage-quarry-rd-snow-2026-01-14',
  property: 'storage-quarry-rd',
  division: DIVISION_SNOW,
  serviceType: 'snow',
  date: '2026-01-14',
  crew: CREW_B,
  crewSize: 2,
  startsAt: '02:40',
  minutes: 95,
  revenue: null,
  equipment: '9\' V-plow, 2 yd V-box',
  accumulationInches: '3.0',
  materialsUsed: '~600 lb bulk salt, drive aisles and the office door',
  crewNote: 'Seasonal flat contract — no per-push billing.',
})

addComplete({
  key: 'storage-old-mill-snow-2026-02-04',
  property: 'storage-old-mill',
  division: DIVISION_SNOW,
  serviceType: 'snow',
  date: '2026-02-04',
  crew: CREW_B,
  crewSize: 2,
  startsAt: '03:15',
  minutes: 105,
  revenue: null,
  equipment: '9\' V-plow, 2 yd V-box',
  accumulationInches: '4.5',
  materialsUsed: '~700 lb bulk salt',
})

addComplete({
  key: 'petrosky-snow-2026-02-04',
  property: 'petrosky-fallbrook',
  division: DIVISION_SNOW,
  serviceType: 'snow',
  date: '2026-02-04',
  crew: CREW_B,
  crewSize: 1,
  startsAt: '05:55',
  minutes: 29,
  revenue: '75.00',
  equipment: '8\' straight blade, F-250',
  accumulationInches: '4.5',
})

addComplete({
  key: 'hollen-snow-2025-12-22',
  property: 'hollen-ridgeway',
  division: DIVISION_SNOW,
  serviceType: 'snow',
  date: '2025-12-22',
  crew: CREW_B,
  crewSize: 1,
  startsAt: '05:10',
  minutes: 23,
  revenue: '55.00',
  equipment: '8\' straight blade, F-250',
  accumulationInches: '2.5',
})

// Canceled visits. Distinct from skipped: no immediate reschedule.
visitAccumulator.push({
  id: seedId('visit', 'boyce-mow-2026-06-26-canceled'),
  propertyId: propertyId('boyce-kestrel'),
  divisionId: DIVISION_LAWNCARE,
  serviceType: 'mowing',
  scheduledDate: '2026-06-26',
  status: 'canceled',
  crewId: crewIdFor(CREW_A),
  assignedCrew: CREW_A,
  cancelReason: 'customer_canceled_service',
  cancelNote: 'Account suspended for non-payment. Remaining season pulled off the schedule.',
  canceledByUserId: USER_OFFICE,
  canceledAt: businessInstant('2026-06-24', '16:40'),
})

visitAccumulator.push({
  id: seedId('visit', 'ridgeline-entry-mow-2026-07-14-canceled'),
  propertyId: propertyId('ridgeline-entry'),
  divisionId: DIVISION_LAWNCARE,
  serviceType: 'mowing',
  scheduledDate: '2026-07-14',
  status: 'canceled',
  crewId: crewIdFor(CREW_B),
  assignedCrew: CREW_B,
  cancelReason: 'duplicate',
  cancelNote: 'Entered twice when the route was rebuilt. Two visits on one date is legal, so this one is canceled rather than deleted.',
  canceledByUserId: USER_OFFICE,
  canceledAt: businessInstant('2026-07-13', '09:05'),
})

// --- Cross-crew help. PER VISIT, never per property (docs/domain-rules.md §3) -------------------
//
// "Crew A finished early and helped Crew B at this address today" has to be expressible, and the
// hours count AGAINST the assisting crew's revenue-per-hour — which is only possible because the
// row hangs off the visit and not the property.

assistAccumulator.push(
  {
    id: seedId('assist', 'heron-fields-july-crew-a'),
    visitId: heronFieldsJulyId,
    crewId: crewIdFor(CREW_A),
    assistingCrew: CREW_A,
    laborHours: '3.50',
    // TURF-020: two of them came over for 1.75h each. Without this the 3.50 is ambiguous in the
    // same way `visits.labor_hours` was — and worse, because assist hours move BOTH crews' numbers.
    assistingCrewSize: 2,
  },
  {
    id: seedId('assist', 'heron-fields-august-crew-a'),
    visitId: heronFieldsAugustId,
    crewId: crewIdFor(CREW_A),
    assistingCrew: CREW_A,
    // Hours genuinely unknown — the office knows Crew A helped but not for how long. Recording
    // the help without the hours is worth more than recording nothing.
    laborHours: null,
    // And with no hours there is nothing a headcount could qualify, which
    // `visit_crew_assists_size_needs_hours` enforces. Kept as the seeded example of that state.
    assistingCrewSize: null,
  },
  {
    id: seedId('assist', 'ridgeline-clubhouse-today-crew-a'),
    visitId: ridgelineClubhouseTodayId,
    crewId: crewIdFor(CREW_A),
    assistingCrew: CREW_A,
    laborHours: '1.25',
    // One hand, 75 minutes.
    assistingCrewSize: 1,
  },
)

// --- Photos ------------------------------------------------------------------------------------
//
// NO BINARY IMAGES ARE DOWNLOADED OR COMMITTED. These are object KEYS only, in the layout the
// storage adapter will use, and they point at objects that DO NOT EXIST until a bucket is
// populated. That is deliberate and verified: the read path degrades to no URL rather than
// erroring, so the thread renders the visit without a thumbnail. If you want real thumbnails in a
// demo, upload any placeholder JPEG to these exact keys.

const photoSpecs: {
  key: string
  visitId: string
  storageKey: string
  caption: string
  takenAt: Date
  byteSize: number
}[] = [
  {
    key: 'hollen-spring-before',
    visitId: hollenSpringCleanupId,
    storageKey: 'visits/2026/03/27/hollen-ridgeway/before-front-beds.jpg',
    caption: 'Front beds before edging',
    takenAt: businessInstant('2026-03-27', '08:12'),
    byteSize: 287_431,
  },
  {
    key: 'hollen-spring-after',
    visitId: hollenSpringCleanupId,
    storageKey: 'visits/2026/03/27/hollen-ridgeway/after-front-beds.jpg',
    caption: 'Front beds mulched',
    takenAt: businessInstant('2026-03-27', '10:48'),
    byteSize: 301_902,
  },
  {
    key: 'hollen-spring-haul',
    visitId: hollenSpringCleanupId,
    storageKey: 'visits/2026/03/27/hollen-ridgeway/trailer-load.jpg',
    caption: '4 yards of leaf litter hauled',
    takenAt: businessInstant('2026-03-27', '10:55'),
    byteSize: 264_118,
  },
  {
    key: 'hollen-makeup-long-grass',
    visitId: hollenMakeupId,
    storageKey: 'visits/2026/06/22/hollen-ridgeway/growth-after-rainout.jpg',
    caption: 'Growth after the Friday rain-out — needed a double pass',
    takenAt: businessInstant('2026-06-22', '09:22'),
    byteSize: 258_774,
  },
  {
    key: 'dental-snow-ramp',
    visitId: seedId('visit', 'dental-larkhaven-pkwy-snow-2026-01-14'),
    storageKey: 'visits/2026/01/14/dental-larkhaven-pkwy/ada-ramp-cleared.jpg',
    caption: 'ADA ramp cleared and salted, 5:02am',
    takenAt: businessInstant('2026-01-14', '05:02'),
    byteSize: 224_560,
  },
  {
    key: 'dental-snow-lot',
    visitId: seedId('visit', 'dental-larkhaven-pkwy-snow-2026-01-14'),
    storageKey: 'visits/2026/01/14/dental-larkhaven-pkwy/lot-cleared.jpg',
    caption: 'Lot cleared before opening',
    takenAt: businessInstant('2026-01-14', '05:18'),
    byteSize: 240_003,
  },
  {
    key: 'township-hall-snow-entrance',
    visitId: seedId('visit', 'township-hall-snow-2026-01-14'),
    storageKey: 'visits/2026/01/14/township-hall/east-entrance-0618.jpg',
    caption: 'East entrance and ADA spaces, 6:18am — ahead of the 6:30 contract time',
    takenAt: businessInstant('2026-01-14', '06:18'),
    byteSize: 233_190,
  },
  {
    key: 'cofield-snow-sand',
    visitId: seedId('visit', 'cofield-snow-2026-01-14'),
    storageKey: 'visits/2026/01/14/cofield-birch-hollow/walk-sanded-no-salt.jpg',
    caption: 'Walk sanded, no salt used (no-salt property)',
    takenAt: businessInstant('2026-01-14', '07:08'),
    byteSize: 198_442,
  },
  {
    key: 'storage-snow-aisles',
    visitId: seedId('visit', 'storage-quarry-rd-snow-2026-01-14'),
    storageKey: 'visits/2026/01/14/storage-quarry-rd/drive-aisles-cleared.jpg',
    caption: 'Drive aisles open, office door salted',
    takenAt: businessInstant('2026-01-14', '04:05'),
    byteSize: 276_355,
  },
  {
    key: 'petrosky-septic-lid',
    visitId: seedId('visit', 'petrosky-mow-2026-08-21'),
    // SEASONAL STORAGE KEY, not only a seasonal caption: the placeholder image is rendered FROM the
    // caption and never re-uploaded once its key exists, so a winter caption on the summer key would
    // show the summer picture forever.
    storageKey: IS_SNOW_SEASON
      ? 'visits/winter/petrosky-fallbrook/apron-pile-placed.jpg'
      : 'visits/2026/08/21/petrosky-fallbrook/septic-lid-marked.jpg',
    caption: IS_SNOW_SEASON
      ? 'Apron pile left of the drive, clear of the septic field'
      : 'Septic lid re-marked with a flag',
    takenAt: businessInstant(TODAY, IS_SNOW_SEASON ? '05:10' : '08:40'),
    byteSize: 212_887,
  },
  {
    key: 'detention-basin-water',
    visitId: seedId('visit', 'ridgeline-detention-mow-2026-08-11'),
    storageKey: 'visits/2026/08/11/ridgeline-detention/basin-standing-water.jpg',
    caption: 'Basin still holding water — walk-behind only below the mark',
    takenAt: businessInstant('2026-08-11', '13:30'),
    byteSize: 269_014,
  },
  {
    key: 'storage-fence-line',
    visitId: seedId('visit', 'storage-old-mill-mow-2026-08-14'),
    storageKey: 'visits/2026/08/14/storage-old-mill/fence-line-trimmed.jpg',
    caption: '40+ posts trimmed by hand — a full tank of string',
    takenAt: businessInstant('2026-08-14', '12:15'),
    byteSize: 254_669,
  },
  {
    key: 'heron-fields-shelters',
    visitId: heronFieldsJulyId,
    storageKey: 'visits/2026/07/20/township-heron-fields/shelters-picked-up.jpg',
    caption: 'Shelters picked up before mowing',
    takenAt: businessInstant('2026-07-20', '06:50'),
    byteSize: 247_310,
  },
  {
    key: 'clubhouse-pool-surround',
    visitId: ridgelineClubhouseTodayId,
    storageKey: IS_SNOW_SEASON
      ? 'visits/winter/ridgeline-clubhouse/pool-house-walks.jpg'
      : 'visits/2026/08/21/ridgeline-clubhouse/pool-surround.jpg',
    caption: IS_SNOW_SEASON ? 'Pool-house walks shoveled by Crew A' : 'Pool surround done by Crew A',
    takenAt: businessInstant(TODAY, IS_SNOW_SEASON ? '04:10' : '08:35'),
    byteSize: 259_781,
  },
]

for (const spec of photoSpecs) addPhoto(spec)

// --- Status events -----------------------------------------------------------------------------
//
// TURF-003 requires every transition logged with a timestamp and an actor. Derived from the
// visits above rather than hand-written, so the audit trail cannot drift out of agreement with
// the status it is supposed to explain.

export const visitRows: readonly SeededVisit[] = visitAccumulator
export const photoRows: PhotoRow[] = photoAccumulator
export const assistRows: AssistRow[] = assistAccumulator

export const statusEventRows: StatusEventRow[] = visitRows.flatMap((visit) => {
  const created: StatusEventRow = {
    id: seedId('status-event', `${visit.id}:created`),
    visitId: visit.id,
    // Null: there is no prior state to move out of when a visit is created.
    fromStatus: null,
    toStatus: 'scheduled',
    actorUserId: USER_OFFICE,
    idempotencyKey: `seed:${visit.id}:created`,
    occurredAt: businessInstant(addDays(visit.scheduledDate, -6), '16:00'),
  }

  if (visit.status === 'scheduled') return [created]

  const actor = visit.status === 'canceled' ? USER_OFFICE : USER_CREW
  const occurredAt =
    visit.completedAt ?? visit.canceledAt ?? visit.arrivalAt ?? businessInstant(visit.scheduledDate, '17:00')

  const terminal: StatusEventRow = {
    id: seedId('status-event', `${visit.id}:${visit.status}`),
    visitId: visit.id,
    fromStatus: 'scheduled',
    toStatus: visit.status,
    actorUserId: actor,
    idempotencyKey: `seed:${visit.id}:${visit.status}`,
    occurredAt: occurredAt instanceof Date ? occurredAt : businessInstant(visit.scheduledDate, '17:00'),
  }

  // A completed visit passed through in_progress on the way. Recording only the endpoint would
  // make the audit timeline claim a transition the lifecycle does not allow in one step.
  if (visit.status !== 'complete') return [created, terminal]

  const started: StatusEventRow = {
    id: seedId('status-event', `${visit.id}:in_progress`),
    visitId: visit.id,
    fromStatus: 'scheduled',
    toStatus: 'in_progress',
    actorUserId: USER_CREW,
    idempotencyKey: `seed:${visit.id}:in_progress`,
    occurredAt: visit.arrivalAt instanceof Date ? visit.arrivalAt : terminal.occurredAt,
  }

  return [created, started, { ...terminal, fromStatus: 'in_progress' as const }]
})
