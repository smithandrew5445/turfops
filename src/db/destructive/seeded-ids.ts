import { accounts, users } from '@/db/schema/auth'
import { customers } from '@/db/schema/customers'
import { divisions } from '@/db/schema/divisions'
import { crewEquipmentAssignments, equipment } from '@/db/schema/equipment'
import { infoArticleImages, infoArticles, infoCategories } from '@/db/schema/info'
import { photos } from '@/db/schema/photos'
import { properties } from '@/db/schema/properties'
import { visitCrewAssists, visitStatusEvents, visits } from '@/db/schema/visits'
import { credentialRows, divisionRows, userRows } from '@/db/seed/accounts'
import { assistRows, customerRows, photoRows, propertyRows, statusEventRows, visitRows } from '@/db/seed/data'
import { assignmentRows, equipmentRows } from '@/db/seed/equipment'
import { infoArticleRows, infoCategoryRows } from '@/db/seed/info'

// WHICH ROWS THE SEED OWNS — the other half of the reset.
//
// The seed is idempotent by deterministic UUIDv5 (src/db/seed/ids.ts), and that is what makes a
// non-destructive seed possible: it can restore a seeded row without knowing what else is in the
// table. The same property, read the other way round, is what makes a SAFE purge possible — every
// id the seed will write is computable before touching the database, so "not written by the seed"
// is a decidable question rather than a guess about timestamps or name prefixes.
//
// This module derives that id set FROM THE SEED'S OWN ROW OBJECTS. It does not re-derive ids with
// seedId(), which would be a second implementation free to disagree: a seed row whose key changed
// would then be purged as a stranger's row on the next reset, and the diff would look harmless.
//
// FOUR TABLES ARE DELIBERATELY NOT PURGEABLE: divisions, crews, users and accounts. Their ids are
// listed here (a caller may want to know them) but `PURGE_ORDER` omits them, because:
//   - `crews` ids are the MIGRATION's random uuids on any migrated database, not the seed's derived
//     ones (see upsertCrews in src/db/seed/index.ts), so "not a seeded id" is FALSE for a crew that
//     is entirely legitimate. Purging by id here would delete the crews and fail on four RESTRICT
//     references, or worse, succeed on a database where those references happened to be absent.
//   - `division:write` and `user:manage` have no Server Action call sites, so no visitor can create
//     a row in `divisions` or `users` in the first place. Purging them would be a destructive
//     operation with no threat to answer for.

/** Every id the seed writes, per table, keyed by the SQL table name for readable log output. */
export const SEEDED_IDS: Readonly<Record<string, readonly string[]>> = {
  divisions: divisionRows.map((row) => row.id).filter(isId),
  users: userRows.map((row) => row.id).filter(isId),
  accounts: credentialRows.map(({ row }) => row.id).filter(isId),
  customers: customerRows.map((row) => row.id).filter(isId),
  properties: propertyRows.map((row) => row.id).filter(isId),
  visits: visitRows.map((row) => row.id).filter(isId),
  visit_crew_assists: assistRows.map((row) => row.id).filter(isId),
  visit_status_events: statusEventRows.map((row) => row.id).filter(isId),
  photos: photoRows.map((row) => row.id).filter(isId),
  equipment: equipmentRows.map((row) => row.id).filter(isId),
  crew_equipment_assignments: assignmentRows.map((row) => row.id).filter(isId),
  info_categories: infoCategoryRows.map((row) => row.id).filter(isId),
  info_articles: infoArticleRows.map((row) => row.id).filter(isId),
  // The seed writes no article images — increment 1 ships the tables and no upload path. An empty
  // seeded-id set means EVERY row here is a stranger's row, which is the correct reading: any image
  // present was uploaded through the app, and on the demo that means a visitor uploaded it.
  info_article_images: [],
}

/** `InferInsertModel` makes `id` optional because the column defaults it; the seed always sets it,
 *  and a row that did not would silently widen the purge to "delete everything". */
function isId(id: string | undefined): id is string {
  return typeof id === 'string' && id !== ''
}

export type PurgeTarget = {
  /** SQL name, for the operator-facing log line. */
  readonly name: string
  readonly table:
    | typeof visitStatusEvents
    | typeof visitCrewAssists
    | typeof photos
    | typeof visits
    | typeof properties
    | typeof customers
    | typeof crewEquipmentAssignments
    | typeof equipment
    | typeof infoArticleImages
    | typeof infoArticles
    | typeof infoCategories
  readonly seededIds: readonly string[]
}

/**
 * The tables a visitor can write to, CHILDREN FIRST.
 *
 * The order is the foreign-key graph read backwards, and it is load-bearing rather than tidy:
 * `photos.visit_id`, `properties.customer_id`, `visits.property_id`,
 * `crew_equipment_assignments.equipment_id` are all `on delete restrict`, so a parent deleted
 * before its children aborts the transaction. Verified against the live FK graph rather than
 * inferred from the schema files.
 *
 * `visit_status_events` and `visit_crew_assists` cascade from `visits`, so deleting a stranger's
 * visit would take them anyway — they are listed first regardless, because the interesting case is
 * the opposite one: a status event written against a SEEDED visit when a visitor started or
 * cancelled it. That row is a stranger's row on a row the seed owns, and nothing but an id check
 * finds it.
 */
export const PURGE_ORDER: readonly PurgeTarget[] = [
  { name: 'visit_status_events', table: visitStatusEvents, seededIds: SEEDED_IDS.visit_status_events ?? [] },
  { name: 'visit_crew_assists', table: visitCrewAssists, seededIds: SEEDED_IDS.visit_crew_assists ?? [] },
  { name: 'photos', table: photos, seededIds: SEEDED_IDS.photos ?? [] },
  { name: 'visits', table: visits, seededIds: SEEDED_IDS.visits ?? [] },
  { name: 'properties', table: properties, seededIds: SEEDED_IDS.properties ?? [] },
  { name: 'customers', table: customers, seededIds: SEEDED_IDS.customers ?? [] },
  {
    name: 'crew_equipment_assignments',
    table: crewEquipmentAssignments,
    seededIds: SEEDED_IDS.crew_equipment_assignments ?? [],
  },
  { name: 'equipment', table: equipment, seededIds: SEEDED_IDS.equipment ?? [] },

  // Slice 3, children before parents.
  //
  // `info_article_images` is NOT here, and the reason is a real constraint rather than an oversight:
  // `purgeStrangers` REFUSES an empty seeded-id list, because `not in ()` deletes every row. The seed
  // writes no article images (increment 1 ships the tables with no upload path), so listing it would
  // throw and take the whole reset with it. It is exempt in the test's `NOT_PURGEABLE` instead, and it
  // cascades from `info_articles` anyway — a visitor's image on a visitor's article goes with it.
  // The gap that leaves: an image on a SEEDED article survives. Revisit when the upload path ships.
  //
  // `info_categories` is purgeable and `divisions` is not, which looks inconsistent and is not:
  // `division:write` has no Server Action call site, so no visitor can create a division. Slice 3
  // ships category authoring, so a visitor CAN create a category — and an invented category left on
  // the demo is a permanently wrong section heading in the shop binder.
  { name: 'info_articles', table: infoArticles, seededIds: SEEDED_IDS.info_articles ?? [] },
  { name: 'info_categories', table: infoCategories, seededIds: SEEDED_IDS.info_categories ?? [] },
]
