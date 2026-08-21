'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { and, eq, inArray, isNull } from 'drizzle-orm'

import { requirePermission } from '@/auth/guard'
import { db } from '@/db/client'
import { equipment } from '@/db/schema/equipment'
import { err, ok, type Result } from '@/lib/result'
import {
  CARRIER_CATEGORIES,
  createEquipmentSchema,
  equipmentIdSchema,
  fieldErrorsFrom,
  updateEquipmentSchema,
  type CreateEquipmentInput,
  type UpdateEquipmentInput,
} from './equipment.schema'

// SERVER ACTIONS FOR THE FLEET RECORD (TURF-032).
//
// Every action in this file, in this order and no other:
//   1. requirePermission('equipment:write') as the FIRST statement. A Server Action is a public
//      endpoint (ADR-0002): Next.js exposes it as a callable URL and anyone can POST arbitrary
//      arguments at it. A dropdown that offered fewer options protects nothing.
//   2. Zod-parse the input. Nothing unvalidated reaches step 3.
//   3. Check the rules a schema cannot see — the ones needing a second row (is the chosen carrier
//      actually a carrier; would this create a cycle).
//   4. Persist.
//   5. Return Result<T> (ADR-0003 §1).
//
// The order matters beyond tidiness: validating before authorizing leaks which fields exist to an
// unauthenticated prober.
//
// THERE IS NO DELETE ACTION, AND THAT IS THE TICKET'S REQUIREMENT, not an omission.
// `crew_equipment_assignments.equipment_id` is `on delete restrict` precisely because that row is
// the evidence behind a right-sizing decision — deleting the mower would erase the record that
// crew 2 ran it for two months, which is the before/after the table exists to hold. Disposal is
// `status = 'sold'` or `'retired'`, both settable through `updateEquipment`. `deleted_at` is the
// separate mistaken-row path and is deliberately not reachable from this form yet: it needs a
// confirmation flow and a "this was a duplicate entry" framing, not a Delete button beside Save.

/** What the UI gets back. Deliberately not the whole row — a Server Action's return value is
 *  serialized to the client, so it carries the id the caller needs to navigate and nothing else.
 *  Notably no purchase price: the caller just sent it and does not need it echoed. */
export type EquipmentMutationResult = {
  equipmentId: string
  name: string
  status: 'active' | 'in_repair' | 'sold' | 'retired'
}

const EQUIPMENT_NOT_FOUND = {
  code: 'EQUIPMENT_NOT_FOUND',
  // Identical whether the machine is absent or soft-deleted: a distinguishable message lets a
  // caller enumerate equipment ids and learn which exist.
  message: 'That machine could not be found.',
} as const

const NAME_TAKEN = {
  code: 'EQUIPMENT_NAME_TAKEN',
  message: 'A machine with that name is already on the list.',
  // Inline against the field the operator typed in, not a form-level banner — they need to know
  // WHICH input to change (ADR-0003 §1).
  fields: { name: 'A machine with that name is already on the list.' },
} as const

/**
 * THE CARRIER CHECK — the rule the schema cannot enforce, because a schema has an id and needs a
 * category.
 *
 * Judgement call 3, enforced server-side as well as in the picker: a truck, a trailer and a skid
 * steer may carry things; a trimmer may not. The database check stops the one-step self-cycle and
 * explicitly nothing more (the schema states that limit), so mounting Truck 2 on the Stihl trimmer
 * is a write Postgres would accept and this function is the only thing that refuses it.
 *
 * ALSO CLOSES THE LONGER-CYCLE GAP THE SCHEMA LEAVES OPEN, at the point the schema nominates:
 * "if nesting ever goes two deep, add the walk in conduit's validation." A carrier may itself have
 * a carrier (a pusher box on a skid steer on a trailer is real), so A → B → A is reachable through
 * this form, and a per-row check constraint cannot see it. The walk below follows the proposed
 * parent's own chain upward and refuses if it arrives back at the row being edited. Bounded by a
 * hop limit so a cycle already in the data — from a hand-typed SQL fix, say — cannot spin here.
 */
async function validateCarrier(
  parentEquipmentId: string,
  selfId: string | null,
): Promise<Result<null>> {
  const rows = await db
    .select({
      id: equipment.id,
      category: equipment.category,
      parentEquipmentId: equipment.parentEquipmentId,
      status: equipment.status,
    })
    .from(equipment)
    .where(and(eq(equipment.id, parentEquipmentId), isNull(equipment.deletedAt)))
    .limit(1)

  const parent = rows[0]
  if (parent === undefined) {
    return err({
      code: 'CARRIER_NOT_FOUND',
      message: 'That carrier could not be found.',
      fields: { parentEquipmentId: 'That carrier is no longer on the list.' },
    })
  }

  if (!CARRIER_CATEGORIES.includes(parent.category)) {
    return err({
      code: 'CARRIER_NOT_A_CARRIER',
      message: 'Only a truck, trailer, or skid steer can carry another machine.',
      fields: {
        parentEquipmentId: 'Only a truck, trailer, or skid steer can carry another machine.',
      },
    })
  }

  // A sold or retired carrier is always a mistake — this year's plow cannot be on the truck we
  // sold. `in_repair` is permitted: a truck in the shop still has its blade bolted to it.
  if (parent.status === 'sold' || parent.status === 'retired') {
    return err({
      code: 'CARRIER_NOT_IN_FLEET',
      message: 'That carrier is no longer in the fleet.',
      fields: { parentEquipmentId: 'That carrier has been sold or retired.' },
    })
  }

  if (selfId === null) return ok(null)

  // The upward walk. `selfId` is the row being edited, so arriving back at it means a cycle.
  let cursor: string | null = parent.parentEquipmentId
  for (let hops = 0; hops < 16 && cursor !== null; hops += 1) {
    if (cursor === selfId) {
      return err({
        code: 'CARRIER_CYCLE',
        message: 'That would mount these two machines on each other.',
        fields: {
          parentEquipmentId: 'That machine is already riding on this one, directly or indirectly.',
        },
      })
    }
    const next = await db
      .select({ parentEquipmentId: equipment.parentEquipmentId })
      .from(equipment)
      .where(and(eq(equipment.id, cursor), isNull(equipment.deletedAt)))
      .limit(1)
    cursor = next[0]?.parentEquipmentId ?? null
  }

  return ok(null)
}

/**
 * Postgres unique-violation, which is how a duplicate name arrives — `equipment_name_unique_ci` is
 * case-insensitive and partial on `deleted_at is null`, so the index is the authority rather than a
 * pre-read. Check-then-insert would race a concurrent create anyway.
 *
 * THE CAUSE CHAIN IS WALKED, AND THAT IS A BUG FIX, NOT DEFENSIVENESS. The first version checked
 * `error.code` on the thrown object only, and the e2e caught what that misses: Drizzle wraps the
 * driver error in a `DrizzleQueryError` carrying the query and params, and postgres-js's real
 * `PostgresError` — the only object with `code: '23505'` on it — sits on `.cause`. So a duplicate
 * machine name was rethrown as an unhandled 500 instead of returning the inline "already on the
 * list" message, and the operator typing a name they had already used got an error page with no way
 * forward. Verified against the live database: the top-level object has no `code` at all.
 *
 * Bounded rather than a `while`, so a self-referencing cause cannot spin.
 */
function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error
  for (let depth = 0; depth < 5 && typeof current === 'object' && current !== null; depth += 1) {
    if ((current as { code?: unknown }).code === '23505') return true
    current = (current as { cause?: unknown }).cause
  }
  return false
}

/** The columns both writes set, mapped from the parsed input. One function so create and edit
 *  cannot disagree about how a field is stored. */
function toColumns(data: CreateEquipmentInput | UpdateEquipmentInput) {
  return {
    name: data.name,
    category: data.category,
    status: data.status,
    parentEquipmentId: data.parentEquipmentId,
    divisionId: data.divisionId,
    make: data.make,
    model: data.model,
    year: data.year,
    serialNumber: data.serialNumber,
    deckWidthInches: data.deckWidthInches,
    purchasePriceMicros: data.purchasePrice,
    purchaseDate: data.purchaseDate,
    notes: data.notes,
  }
}

/**
 * Add a machine to the fleet.
 *
 * A null carrier is the ORDINARY case and is never treated as missing data: it is August, the
 * plows are off the trucks and on a stand in the shop, and both seeded plows have a null parent
 * because that is the true state (green-thumb, 2026-08-21).
 */
export async function createEquipment(input: unknown): Promise<Result<EquipmentMutationResult>> {
  const auth = await requirePermission('equipment:write')
  if (!auth.ok) return auth

  const parsed = createEquipmentSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'Check the highlighted fields and try again.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }
  const data = parsed.data

  if (data.parentEquipmentId !== null) {
    // No self-check on create: the row has no id yet, so a cycle is unreachable.
    const carrier = await validateCarrier(data.parentEquipmentId, null)
    if (!carrier.ok) return carrier
  }

  try {
    const inserted = await db
      .insert(equipment)
      .values(toColumns(data))
      .returning({ id: equipment.id, name: equipment.name, status: equipment.status })

    const row = inserted[0]
    if (row === undefined) {
      // An insert with no returned row is not an expected failure — it means the statement did not
      // do what the type says. Thrown rather than returned so it reaches an error boundary and a
      // log, per ADR-0003's split.
      throw new Error('createEquipment: insert returned no row.')
    }

    revalidatePath('/equipment')
    return ok({ equipmentId: row.id, name: row.name, status: row.status })
  } catch (error) {
    if (isUniqueViolation(error)) return err(NAME_TAKEN)
    throw error
  }
}

/**
 * Edit a machine — including its lifecycle state and its carrier.
 *
 * THE CARRIER IS CLEARABLE, and that is the acceptance criterion a naive form fails. An empty
 * carrier option parses to null (see `optionalUuid`) and is written as null, so taking the blade
 * off the truck in April is one save. A form that could only ever SET a parent would leave the
 * record claiming a plow is mounted in July.
 */
export async function updateEquipment(input: unknown): Promise<Result<EquipmentMutationResult>> {
  const auth = await requirePermission('equipment:write')
  if (!auth.ok) return auth

  const parsed = updateEquipmentSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'Check the highlighted fields and try again.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }
  const data = parsed.data

  if (data.parentEquipmentId !== null) {
    const carrier = await validateCarrier(data.parentEquipmentId, data.id)
    if (!carrier.ok) return carrier
  }

  try {
    const updated = await db
      .update(equipment)
      .set({ ...toColumns(data), updatedAt: new Date() })
      // `deleted_at is null` in the WHERE, not just the id: a soft-deleted row is a mistaken
      // entry and editing it back into existence would resurrect the duplicate the soft delete
      // was resolving.
      .where(and(eq(equipment.id, data.id), isNull(equipment.deletedAt)))
      .returning({ id: equipment.id, name: equipment.name, status: equipment.status })

    const row = updated[0]
    if (row === undefined) return err(EQUIPMENT_NOT_FOUND)

    revalidatePath('/equipment')
    revalidatePath(`/equipment/${row.id}`)
    return ok({ equipmentId: row.id, name: row.name, status: row.status })
  } catch (error) {
    if (isUniqueViolation(error)) return err(NAME_TAKEN)
    throw error
  }
}

// ---------------------------------------------------------------------------
// The form's entry point
// ---------------------------------------------------------------------------

/** What `useActionState` holds between attempts. The error branch only — a success redirects. */
export type EquipmentFormState = {
  result?: Result<EquipmentMutationResult>
}

/**
 * THE FORM'S ACTION, and the reason the form works with JavaScript disabled.
 *
 * FormData is interpreted HERE, on the server, rather than assembled into an object by the client
 * component. That ordering is the whole progressive-enhancement story: a native form POST delivers
 * FormData and nothing else, so an action that expected a pre-built object would only ever work
 * once the bundle had loaded. The owner adding a machine at 6am on a shop laptop gets a working
 * form either way.
 *
 * Every value arrives as a string (or null for an absent key) and NOTHING is interpreted here —
 * `formData.get` feeds the schema directly, so the Zod parse remains the single place a raw string
 * becomes a typed value (ADR-0002).
 *
 * ON SUCCESS IT REDIRECTS to the list, which is why the returned state only ever carries a
 * failure. `redirect` throws a control-flow signal Next catches, so it must sit OUTSIDE the
 * try/catch in the actions above — hence it is here rather than inside them, and the two
 * lower-level actions stay directly callable and directly testable.
 */
export async function submitEquipmentForm(
  _previous: EquipmentFormState,
  formData: FormData,
): Promise<EquipmentFormState> {
  // `id` present means edit. Read from the form as a hidden field and NOT trusted as authority —
  // `updateEquipment` re-authorizes and the schema re-parses it as a uuid.
  const rawId = formData.get('id')
  const isEdit = typeof rawId === 'string' && rawId !== ''

  const input = {
    ...(isEdit ? { id: rawId } : {}),
    name: formData.get('name'),
    category: formData.get('category'),
    status: formData.get('status'),
    parentEquipmentId: formData.get('parentEquipmentId'),
    divisionId: formData.get('divisionId'),
    make: formData.get('make'),
    model: formData.get('model'),
    year: formData.get('year'),
    serialNumber: formData.get('serialNumber'),
    deckWidthInches: formData.get('deckWidthInches'),
    purchasePrice: formData.get('purchasePrice'),
    purchaseDate: formData.get('purchaseDate'),
    notes: formData.get('notes'),
  }

  const result = isEdit ? await updateEquipment(input) : await createEquipment(input)
  if (!result.ok) return { result }

  // Outside any try/catch: `redirect` signals by throwing, and catching it would render the form
  // again on a successful save.
  redirect('/equipment')
}

/**
 * DETACH EVERY MACHINE FROM A CARRIER, in one write.
 *
 * The narrow-but-real operation the fleet actually performs: in April the blade comes off, the
 * V-box comes out of the bed, and Truck 3 goes back to pulling the mulch trailer. Doing that
 * through the edit form is one save per attachment, and the failure mode of a five-save chore is
 * that it does not get done — which is how the record ends up describing a fleet that no longer
 * exists, the exact failure the ticket's "Why" section names.
 *
 * This is NOT a `crew_equipment_assignments` write. Closing an assignment row when a machine
 * physically moves is TURF-033's job and this action deliberately does not touch that table — the
 * two are separate facts, and conflating them here would half-implement the history.
 */
export async function detachFromCarrier(input: unknown): Promise<Result<{ detached: number }>> {
  const auth = await requirePermission('equipment:write')
  if (!auth.ok) return auth

  const parsed = equipmentIdSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'That is not a machine we can unload.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }

  const detached = await db
    .update(equipment)
    .set({ parentEquipmentId: null, updatedAt: new Date() })
    .where(
      and(
        eq(equipment.parentEquipmentId, parsed.data.id),
        isNull(equipment.deletedAt),
        // Only live states, so unloading a trailer does not quietly re-touch a sold machine's row.
        inArray(equipment.status, ['active', 'in_repair']),
      ),
    )
    .returning({ id: equipment.id })

  revalidatePath('/equipment')
  return ok({ detached: detached.length })
}
