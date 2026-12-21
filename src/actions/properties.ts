'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { and, eq, isNull } from 'drizzle-orm'

import { requirePermission } from '@/auth/guard'
import { db } from '@/db/client'
import { customers } from '@/db/schema/customers'
import { properties } from '@/db/schema/properties'
import { err, ok, type Result } from '@/lib/result'
import {
  createPropertySchema,
  fieldErrorsFrom,
  updateCrewNotesSchema,
  updatePropertySchema,
  type CreatePropertyInput,
  type UpdatePropertyInput,
} from './properties.schema'

// SERVER ACTIONS FOR THE PROPERTY RECORD (TURF-002, TURF-010).
//
// The write path that did not exist. `property:write` has been in the permission vocabulary since
// TURF-011 and was consumed by nothing — which is the tell that an owner who learned something
// about a property at 4pm had nowhere to put it. The standing crew notes were readable on two
// screens and changeable on neither.
//
// Every action in this file, in this order and no other:
//   1. requirePermission('property:write') as the FIRST statement. A Server Action is a public
//      endpoint (ADR-0002): Next.js exposes it as a callable URL and anyone can POST arbitrary
//      arguments at it. A page that only office users can navigate to protects nothing.
//   2. Zod-parse the input. Nothing unvalidated reaches step 3.
//   3. Check the rules a schema cannot see — the ones needing a second row (does that customer
//      exist).
//   4. Persist.
//   5. Return Result<T> (ADR-0003 §1).
//
// The order matters beyond tidiness: validating before authorizing leaks which fields exist to an
// unauthenticated prober.
//
// THERE IS NO DELETE ACTION. A property is the anchor for completed-visit and photo evidence —
// `visits.property_id` points here and the customer FK is `on delete restrict` for the same reason.
// Taking a property out of service is `is_active = false`, which the edit form sets; `deleted_at`
// is the separate mistaken-row path and needs a confirmation flow and a "this was a duplicate
// entry" framing, not a Delete button beside Save. Deliberately not reachable from this form.
//
// GEOCODING IS NOT CALLED HERE, and that is TURF-010's explicit instruction rather than an
// oversight: lat/lng stay nullable and manual address entry is correct for now. The four geocode
// columns move as one unit (`properties_geocode_complete`), so a create that wrote a latitude and
// no `geocoded_at` would violate the check — which is why this module writes none of them and
// leaves all four null. The US Census adapter therefore still has no caller; see the report.

/** What the UI gets back. Deliberately not the whole row — a Server Action's return value is
 *  serialized to the client, so it carries the id the caller needs to navigate and the address it
 *  needs to confirm the save, and nothing else. */
export type PropertyMutationResult = {
  propertyId: string
  addressLine1: string
}

const PROPERTY_NOT_FOUND = {
  code: 'PROPERTY_NOT_FOUND',
  // Identical whether the property is absent or soft-deleted: a distinguishable message lets a
  // caller enumerate property ids and learn which exist.
  message: 'That property could not be found.',
} as const

/**
 * THE CUSTOMER CHECK — the rule the schema cannot enforce, because a schema has an id and needs a
 * row.
 *
 * `properties.customer_id` is `not null references customers(id) on delete restrict`, so a bad id
 * is a foreign-key violation, which ADR-0003 would surface as a 500 through an error boundary. The
 * customer is auto-selected from context on the real form, so the only way to get here is a
 * hand-made POST or a customer soft-deleted between page render and save — the second of which is
 * a genuine race an owner could hit, and it deserves a sentence rather than an error page.
 *
 * A SOFT-DELETED CUSTOMER IS REFUSED. Customers are soft-deleted rather than removed precisely
 * because their service locations and visit history hang off them; attaching a NEW property to a
 * closed account would be creating work for a customer we have stopped serving.
 */
async function validateCustomer(customerId: string): Promise<Result<null>> {
  const rows = await db
    .select({ id: customers.id })
    .from(customers)
    .where(and(eq(customers.id, customerId), isNull(customers.deletedAt)))
    .limit(1)

  if (rows[0] === undefined) {
    return err({
      code: 'CUSTOMER_NOT_FOUND',
      message: 'That account could not be found.',
      // Inline against the field the operator chose in, not a form-level banner — they need to
      // know WHICH input to change (ADR-0003 §1).
      fields: { customerId: 'That account is no longer on the books.' },
    })
  }

  return ok(null)
}

/** The columns both writes set, mapped from the parsed input. One function so create and edit
 *  cannot disagree about how a field is stored. */
function toColumns(data: CreatePropertyInput | UpdatePropertyInput) {
  return {
    customerId: data.customerId,
    label: data.label,
    addressLine1: data.addressLine1,
    addressLine2: data.addressLine2,
    city: data.city,
    state: data.state,
    postalCode: data.postalCode,
    type: data.type,
    turfAreaSqft: data.turfAreaSqft,
    estimatedServiceMinutes: data.estimatedServiceMinutes,
    gateDetails: data.gateDetails,
    obstacles: data.obstacles,
    slopeNotes: data.slopeNotes,
    parkingNotes: data.parkingNotes,
    crewNotes: data.crewNotes,
    requiresAccessCode: data.requiresAccessCode,
    hasAnimalWarning: data.hasAnimalWarning,
    isNoSalt: data.isNoSalt,
    noSaltAlternative: data.noSaltAlternative,
    snowPileRestrictions: data.snowPileRestrictions,
  }
}

/**
 * Add a service location to an account.
 *
 * NO COORDINATES ARE WRITTEN — see the module note. `route_sort_order` also keeps its column
 * default of 0, deliberately: guessing a position from a create form would put a new property at
 * a place in the route nobody chose.
 *
 * THE CONSEQUENCE, stated plainly (TURF-067): a new property sorts at position 0 within its
 * division, tie-broken by address, so it lands at the FRONT of its standing route. Nothing in the
 * app writes `route_sort_order` except the seed — there is no standing-route editor. What the office
 * CAN do is reorder a given day's stops on /board (TURF-068, `visits.display_sequence`), which wins
 * over this column for that day only.
 */
export async function createProperty(input: unknown): Promise<Result<PropertyMutationResult>> {
  const auth = await requirePermission('property:write')
  if (!auth.ok) return auth

  const parsed = createPropertySchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'Check the highlighted fields and try again.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }
  const data = parsed.data

  const customer = await validateCustomer(data.customerId)
  if (!customer.ok) return customer

  const inserted = await db
    .insert(properties)
    .values(toColumns(data))
    .returning({ id: properties.id, addressLine1: properties.addressLine1 })

  const row = inserted[0]
  if (row === undefined) {
    // An insert with no returned row is not an expected failure — it means the statement did not do
    // what the type says. Thrown rather than returned so it reaches an error boundary and a log,
    // per ADR-0003's split.
    throw new Error('createProperty: insert returned no row.')
  }

  revalidatePath('/properties')
  return ok({ propertyId: row.id, addressLine1: row.addressLine1 })
}

/** Edit a property's data — everything the create form sets, pre-populated. */
export async function updateProperty(input: unknown): Promise<Result<PropertyMutationResult>> {
  const auth = await requirePermission('property:write')
  if (!auth.ok) return auth

  const parsed = updatePropertySchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'Check the highlighted fields and try again.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }
  const data = parsed.data

  const customer = await validateCustomer(data.customerId)
  if (!customer.ok) return customer

  const updated = await db
    .update(properties)
    .set({ ...toColumns(data), updatedAt: new Date() })
    // `deleted_at is null` in the WHERE, not just the id: a soft-deleted row is a mistaken entry,
    // and editing it back into existence would resurrect whatever the soft delete was resolving.
    .where(and(eq(properties.id, data.id), isNull(properties.deletedAt)))
    .returning({ id: properties.id, addressLine1: properties.addressLine1 })

  const row = updated[0]
  if (row === undefined) return err(PROPERTY_NOT_FOUND)

  revalidatePath('/properties')
  revalidatePath(`/properties/${row.id}`)
  return ok({ propertyId: row.id, addressLine1: row.addressLine1 })
}

/**
 * SAVE THE STANDING CREW NOTES, AND NOTHING ELSE.
 *
 * The highest-value text in the app, and the field that gets changed most often and in the
 * smallest increments — the owner learns one thing about one property at 4pm. Its own action for
 * the reason `updateCrewNotesSchema` states: a two-field write cannot blank a column it does not
 * mention, whereas an inline editor posting through `updateProperty` would have to round-trip the
 * address, the ZIP, the turf area and three flags, and would silently null any one of them it
 * failed to echo.
 *
 * CLEARING IS ALLOWED. An emptied textarea parses to null, because a gate code that has been
 * changed by the homeowner is worse than no gate code — a crew that trusts a stale code stands at
 * a locked gate having stopped looking for the real answer.
 *
 * NEWLINES SURVIVE, which is the ticket's criterion: the schema normalises CRLF to LF and trims
 * only the ends of the whole string, so the blank line between "gate code 4417" and "dog escapes"
 * is still there when the crew reads it at arm's length.
 *
 * OFFICE ONLY, by `property:write` — a permission crew cannot hold, enforced by a module-load
 * invariant in src/lib/auth/roles.ts. That is TURF-002's "office users can edit notes; crew can
 * only read", and it is enforced here rather than by the absence of a button on the field screen.
 */
export async function updateCrewNotes(input: unknown): Promise<Result<PropertyMutationResult>> {
  const auth = await requirePermission('property:write')
  if (!auth.ok) return auth

  const parsed = updateCrewNotesSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'That note could not be saved.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }
  const data = parsed.data

  const updated = await db
    .update(properties)
    .set({ crewNotes: data.crewNotes, updatedAt: new Date() })
    .where(and(eq(properties.id, data.id), isNull(properties.deletedAt)))
    .returning({ id: properties.id, addressLine1: properties.addressLine1 })

  const row = updated[0]
  if (row === undefined) return err(PROPERTY_NOT_FOUND)

  // Both surfaces, because they render the same component from the same column and a note the
  // office edited that the crew cannot see is a crew standing at a locked gate. `/today` and
  // `/board` read the crew notes through their own queries.
  revalidatePath(`/properties/${row.id}`)
  revalidatePath('/today')
  revalidatePath('/board')
  return ok({ propertyId: row.id, addressLine1: row.addressLine1 })
}

// ---------------------------------------------------------------------------
// The forms' entry points
// ---------------------------------------------------------------------------

/** What `useActionState` holds between attempts on the full property form. The error branch only —
 *  a success redirects. */
export type PropertyFormState = {
  result?: Result<PropertyMutationResult>
}

/**
 * THE FULL FORM'S ACTION, and the reason the form works with JavaScript disabled.
 *
 * FormData is interpreted HERE, on the server, rather than assembled into an object by the client
 * component. That ordering is the whole progressive-enhancement story: a native form POST delivers
 * FormData and nothing else, so an action that expected a pre-built object would only ever work
 * once the bundle had loaded.
 *
 * Every value arrives as a string (or null for an absent key) and NOTHING is interpreted here —
 * `formData.get` feeds the schema directly, so the Zod parse remains the single place a raw string
 * becomes a typed value (ADR-0002). The three checkboxes are the clearest case: an unchecked box
 * sends no key at all, and it is the schema that decides null means false.
 *
 * ON SUCCESS IT REDIRECTS to the property record, which is TURF-010's criterion and why the
 * returned state only ever carries a failure. `redirect` throws a control-flow signal Next catches,
 * so it sits outside any try/catch — hence it is here rather than inside the two actions above,
 * which stay directly callable and directly testable.
 */
export async function submitPropertyForm(
  _previous: PropertyFormState,
  formData: FormData,
): Promise<PropertyFormState> {
  // `id` present means edit. Read from the form as a hidden field and NOT trusted as authority —
  // `updateProperty` re-authorizes and the schema re-parses it as a uuid.
  const rawId = formData.get('id')
  const isEdit = typeof rawId === 'string' && rawId !== ''

  const input = {
    ...(isEdit ? { id: rawId } : {}),
    customerId: formData.get('customerId'),
    label: formData.get('label'),
    addressLine1: formData.get('addressLine1'),
    addressLine2: formData.get('addressLine2'),
    city: formData.get('city'),
    state: formData.get('state'),
    postalCode: formData.get('postalCode'),
    type: formData.get('type'),
    turfAreaSqft: formData.get('turfAreaSqft'),
    estimatedServiceMinutes: formData.get('estimatedServiceMinutes'),
    gateDetails: formData.get('gateDetails'),
    obstacles: formData.get('obstacles'),
    slopeNotes: formData.get('slopeNotes'),
    parkingNotes: formData.get('parkingNotes'),
    crewNotes: formData.get('crewNotes'),
    requiresAccessCode: formData.get('requiresAccessCode'),
    hasAnimalWarning: formData.get('hasAnimalWarning'),
    isNoSalt: formData.get('isNoSalt'),
    noSaltAlternative: formData.get('noSaltAlternative'),
    snowPileRestrictions: formData.get('snowPileRestrictions'),
  }

  const result = isEdit ? await updateProperty(input) : await createProperty(input)
  if (!result.ok) return { result }

  // Outside any try/catch: `redirect` signals by throwing, and catching it would render the form
  // again on a successful save. TURF-010: on success, land on the property record.
  redirect(`/properties/${result.data.propertyId}`)
}

/** What `useActionState` holds for the inline note editor. Unlike the full form there is NO
 *  redirect on success — the editor is an island on the property record and a save leaves the
 *  operator where they were, so the success branch is a real state the UI renders. */
export type CrewNotesFormState = {
  result?: Result<PropertyMutationResult>
  /** Set on a successful save so the island can collapse back to the read view and say so. */
  isSaved?: boolean
}

/**
 * THE INLINE EDITOR'S ACTION. Same progressive-enhancement contract as the full form and one
 * deliberate difference: it does not redirect.
 *
 * `revalidatePath` in `updateCrewNotes` re-renders the property record with the new note, so the
 * panel above the editor is already correct when this returns — the operator sees the note they
 * just typed in its final rendered form, on the same screen, without a navigation. That is what
 * makes a one-line 4pm edit cheap, which is the whole judgement call.
 */
export async function submitCrewNotesForm(
  _previous: CrewNotesFormState,
  formData: FormData,
): Promise<CrewNotesFormState> {
  const result = await updateCrewNotes({
    id: formData.get('id'),
    crewNotes: formData.get('crewNotes'),
  })

  if (!result.ok) return { result }
  return { result, isSaved: true }
}
