import { quickbooksConnection } from '@/db/schema/accounting'
import { accounts, users } from '@/db/schema/auth'
import { crewPersonAssignments } from '@/db/schema/crew-people'
import { customers } from '@/db/schema/customers'
import { invoices } from '@/db/schema/invoices'
import { leadEvents, leads } from '@/db/schema/leads'
import { emailOptOuts, messageDeliveries, messageTemplates } from '@/db/schema/messages'
import { divisions } from '@/db/schema/divisions'
import { crewEquipmentAssignments, equipment } from '@/db/schema/equipment'
import { equipmentDailyLogs } from '@/db/schema/equipment-logs'
import { infoArticleImages, infoArticles, infoCategories } from '@/db/schema/info'
import { photos } from '@/db/schema/photos'
import { properties } from '@/db/schema/properties'
import { quoteLines, quotes } from '@/db/schema/quotes'
import { visitCrewAssists, visitStatusEvents, visits } from '@/db/schema/visits'
import { credentialRows, divisionRows, userRows } from '@/db/seed/accounts'
import { assistRows, customerRows, photoRows, propertyRows, statusEventRows, visitRows } from '@/db/seed/data'
import { assignmentRows, equipmentDailyLogRows, equipmentRows } from '@/db/seed/equipment'
import { infoArticleRows, infoCategoryRows } from '@/db/seed/info'
import { infoImageRows } from '@/db/seed/info-image-data'
import { invoiceRows } from '@/db/seed/business'
import { leadEventRows, leadRows } from '@/db/seed/leads'
import { quoteLineRows, quoteRows } from '@/db/seed/quotes'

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
  leads: leadRows.map((row) => row.id).filter(isId),
  invoices: invoiceRows.map((row) => row.id).filter(isId),
  quotes: quoteRows.map((row) => row.id).filter(isId),
  quote_lines: quoteLineRows.map((row) => row.id).filter(isId),
  lead_events: leadEventRows.map((row) => row.id).filter(isId),
  visits: visitRows.map((row) => row.id).filter(isId),
  visit_crew_assists: assistRows.map((row) => row.id).filter(isId),
  visit_status_events: statusEventRows.map((row) => row.id).filter(isId),
  photos: photoRows.map((row) => row.id).filter(isId),
  equipment: equipmentRows.map((row) => row.id).filter(isId),
  crew_equipment_assignments: assignmentRows.map((row) => row.id).filter(isId),
  info_categories: infoCategoryRows.map((row) => row.id).filter(isId),
  info_articles: infoArticleRows.map((row) => row.id).filter(isId),
  // TURF-049 seeded 2 images onto the "Stringing the weed eater" article. Any OTHER image present
  // was uploaded through the app, and on the demo that means a visitor uploaded it — so the keep-list
  // is the two seeded ones, and everything else is a stranger's row.
  info_article_images: infoImageRows.map((row) => row.id).filter(isId),
  // TURF-060, and this entry replaces an exemption that said "seed owns none; table starts empty".
  // That was true when the ticket was written and is no longer: the seed now writes 5 readings for
  // Truck 1, ending YESTERDAY (src/db/seed/equipment.ts explains why it deliberately stops there).
  //
  // The consequence of leaving it exempt was the same shape as TURF-065 one table over. Nothing
  // purged this table at all, so a reading written by an e2e run or by a demo visitor persisted
  // FOREVER — permanent in a table whose whole purpose is being a tax record, and invisible because
  // the reset reported nothing about it.
  equipment_daily_logs: equipmentDailyLogRows.map((row) => row.id).filter(isId),
}

/** `InferInsertModel` makes `id` optional because the column defaults it; the seed always sets it,
 *  and a row that did not would silently widen the purge to "delete everything". */
function isId(id: string | undefined): id is string {
  return typeof id === 'string' && id !== ''
}

/**
 * The `seededIds` value for a table the seed deliberately owns NO rows of: the reset deletes all of it.
 *
 * A named marker rather than an empty list, because an empty list is also what a seed module that
 * failed to load looks like, and `not in ()` would then delete a table the demo needs. The reset
 * keeps refusing the empty list; emptying a table has to be asked for by name.
 *
 * For person-shaped tables (docs/security-baseline.md § the person-shaped boundary): the demo runs the
 * same code as the owner's instance and simply seeds nobody, so any row there was typed by a visitor.
 */
export const PURGE_ALL = 'purge-all'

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
    | typeof leads
    | typeof leadEvents
    | typeof quotes
    | typeof quoteLines
    | typeof invoices
    | typeof messageDeliveries
    | typeof messageTemplates
    | typeof emailOptOuts
    | typeof quickbooksConnection
    | typeof crewEquipmentAssignments
    | typeof crewPersonAssignments
    | typeof equipment
    | typeof equipmentDailyLogs
    | typeof infoArticleImages
    | typeof infoArticles
    | typeof infoCategories
  readonly seededIds: readonly string[] | typeof PURGE_ALL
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
  // Addresses a visitor typed, and their edits to the wording. The seed writes none of these.
  { name: 'message_deliveries', table: messageDeliveries, seededIds: PURGE_ALL },
  { name: 'message_templates', table: messageTemplates, seededIds: PURGE_ALL },
  { name: 'email_opt_outs', table: emailOptOuts, seededIds: PURGE_ALL },
  { name: 'quickbooks_connection', table: quickbooksConnection, seededIds: PURGE_ALL },
  { name: 'invoices', table: invoices, seededIds: SEEDED_IDS.invoices ?? [] },
  { name: 'quote_lines', table: quoteLines, seededIds: SEEDED_IDS.quote_lines ?? [] },
  { name: 'quotes', table: quotes, seededIds: SEEDED_IDS.quotes ?? [] },
  { name: 'lead_events', table: leadEvents, seededIds: SEEDED_IDS.lead_events ?? [] },
  { name: 'leads', table: leads, seededIds: SEEDED_IDS.leads ?? [] },
  { name: 'customers', table: customers, seededIds: SEEDED_IDS.customers ?? [] },
  {
    name: 'crew_equipment_assignments',
    table: crewEquipmentAssignments,
    seededIds: SEEDED_IDS.crew_equipment_assignments ?? [],
  },
  // Real people's names, typed by a visitor or by the owner trying the screen (TURF-069).
  { name: 'crew_person_assignments', table: crewPersonAssignments, seededIds: PURGE_ALL },
  { name: 'equipment', table: equipment, seededIds: SEEDED_IDS.equipment ?? [] },

  // Slice 3, children before parents.
  //
  // `info_categories` is purgeable and `divisions` is not, which looks inconsistent and is not:
  // `division:write` has no Server Action call site, so no visitor can create a division. Slice 3
  // ships category authoring, so a visitor CAN create a category — and an invented category left on
  // the demo is a permanently wrong section heading in the shop binder.
  { name: 'info_article_images', table: infoArticleImages, seededIds: SEEDED_IDS.info_article_images ?? [] },
  { name: 'info_articles', table: infoArticles, seededIds: SEEDED_IDS.info_articles ?? [] },
  { name: 'info_categories', table: infoCategories, seededIds: SEEDED_IDS.info_categories ?? [] },

  // Slice 4 (TURF-060). BEFORE `equipment` would matter if equipment were purgeable — the FK is
  // `restrict` precisely so a tax record survives its machine being retired — but `equipment` is not
  // in this list, so ordering here is only about readability.
  //
  // Purged by seeded id like everything else: the 5 seeded readings stay, and a reading an e2e run or
  // a visitor wrote is a stranger's row and goes. Without this the table was never purged at all.
  { name: 'equipment_daily_logs', table: equipmentDailyLogs, seededIds: SEEDED_IDS.equipment_daily_logs ?? [] },
]
