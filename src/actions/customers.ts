'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { and, eq, isNull } from 'drizzle-orm'

import { requirePermission } from '@/auth/guard'
import { db } from '@/db/client'
import { customers } from '@/db/schema/customers'
import { err, ok, type Result } from '@/lib/result'
import {
  createCustomerSchema,
  fieldErrorsFrom,
  updateCustomerSchema,
  type CreateCustomerInput,
  type UpdateCustomerInput,
} from './customers.schema'

// SERVER ACTIONS FOR THE CUSTOMER RECORD (TURF-009).
//
// The write path that did not exist. `customer:write` has been in the permission vocabulary since
// TURF-011 and was consumed by nothing — so the billing entity, which is what the business actually
// invoices, could be neither created nor corrected through the app. A wrong AP email meant an
// invoice that looked sent and was not, with no screen to fix it on.
//
// Every action in this file, in this order and no other:
//   1. requirePermission('customer:write') as the FIRST statement. A Server Action is a public
//      endpoint (ADR-0002): Next.js exposes it as a callable URL and anyone can POST arbitrary
//      arguments at it. A page that only office users can navigate to protects nothing.
//   2. Zod-parse the input. Nothing unvalidated reaches step 3.
//   3. Persist.
//   4. Return Result<T> (ADR-0003 §1).
//
// The order matters beyond tidiness: validating before authorizing leaks which fields exist to an
// unauthenticated prober.
//
// THERE IS NO SECOND-ROW CHECK STEP HERE, unlike properties.ts and equipment.ts. A customer is the
// TOP of the ownership chain — it references nothing, so there is no "does the thing you chose
// exist" rule for an action to enforce. Both of the rules a schema cannot see on its own are
// cross-FIELD rather than cross-ROW (emailed invoices need an address; only an org can be tax
// exempt), so they live in the schema's `superRefine` where the whole payload is in scope.
//
// THERE IS NO DELETE ACTION. A customer anchors invoices and completed-visit history, which are
// financial and legal records — `properties.customer_id` is `on delete restrict` for exactly that
// reason, so a hard delete of an account with addresses is refused by Postgres anyway. Closing an
// account is `status = 'inactive'`, which the edit form sets and which keeps the history; suspending
// for non-payment is `status = 'suspended'`. `deleted_at` is the separate mistaken-row path and
// needs a confirmation flow and a "this was a duplicate entry" framing, not a Delete button beside
// Save. Deliberately not reachable from this form.

/** What the UI gets back. Deliberately not the whole row — a Server Action's return value is
 *  serialized to the client, so it carries the id the caller needs to navigate and the name it needs
 *  to confirm the save, and nothing else. Notably no terms and no certificate number. */
export type CustomerMutationResult = {
  customerId: string
  name: string
}

const CUSTOMER_NOT_FOUND = {
  code: 'CUSTOMER_NOT_FOUND',
  // Identical whether the account is absent or soft-deleted: a distinguishable message lets a caller
  // enumerate customer ids and learn which exist.
  message: 'That account could not be found.',
} as const

/** The columns both writes set, mapped from the parsed input. One function so create and edit cannot
 *  disagree about how a field is stored. */
function toColumns(data: CreateCustomerInput | UpdateCustomerInput) {
  return {
    name: data.name,
    status: data.status,
    type: data.type,
    billingContactName: data.billingContactName,
    billingEmail: data.billingEmail,
    billingPhone: data.billingPhone,
    billingAddressLine1: data.billingAddressLine1,
    billingAddressLine2: data.billingAddressLine2,
    billingCity: data.billingCity,
    billingState: data.billingState,
    billingPostalCode: data.billingPostalCode,
    terms: data.terms,
    invoiceDeliveryMethod: data.invoiceDeliveryMethod,
    customerSince: data.customerSince,
    taxExemptCertificate: data.taxExemptCertificate,
  }
}

/**
 * Open an account.
 *
 * THE NAME IS THE ONLY REQUIRED FIELD, and that is a domain requirement rather than leniency: the
 * owner takes a call, agrees to quote a property, and needs the account to exist before the address
 * can hang off it. A form demanding a billing address and payment terms up front is a form that
 * gets filled in with guesses, and a guessed net-30 on an account that pays by card is worse than a
 * blank the owner comes back to.
 *
 * DUPLICATE NAMES ARE PERMITTED, deliberately, and unlike `equipment` there is no unique index to
 * catch one. Two unrelated residential accounts can genuinely both be "Smith" — and the harm runs
 * the other way here: a refused save on a real second Smith leaves the owner inventing "Smith 2",
 * which corrupts the name that appears on an invoice. The property list shows the account beside
 * each address, which is what actually disambiguates two same-named accounts in practice.
 */
export async function createCustomer(input: unknown): Promise<Result<CustomerMutationResult>> {
  const auth = await requirePermission('customer:write')
  if (!auth.ok) return auth

  const parsed = createCustomerSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'Check the highlighted fields and try again.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }

  const inserted = await db
    .insert(customers)
    .values(toColumns(parsed.data))
    .returning({ id: customers.id, name: customers.name })

  const row = inserted[0]
  if (row === undefined) {
    // An insert with no returned row is not an expected failure — it means the statement did not do
    // what the type says. Thrown rather than returned so it reaches an error boundary and a log, per
    // ADR-0003's split.
    throw new Error('createCustomer: insert returned no row.')
  }

  revalidatePath('/customers')
  return ok({ customerId: row.id, name: row.name })
}

/**
 * Edit an account — including its standing.
 *
 * THE STATUS IS SETTABLE HERE AND THAT IS THE POINT OF THE FORM. Suspending for non-payment is the
 * lever with the largest operational consequence in Slice 1: the field screen hard-blocks work at a
 * suspended account's properties (docs/domain-rules.md §5), so this is the one write that stops a
 * crew doing unpaid work. Before this action that column was reachable only by hand-typed SQL.
 *
 * Reinstating is the same write in reverse, which is why status is a plain picker rather than a
 * one-way "Suspend" button: an account that has paid must be un-suspendable in one save by whoever
 * took the payment.
 */
export async function updateCustomer(input: unknown): Promise<Result<CustomerMutationResult>> {
  const auth = await requirePermission('customer:write')
  if (!auth.ok) return auth

  const parsed = updateCustomerSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'Check the highlighted fields and try again.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }
  const data = parsed.data

  const updated = await db
    .update(customers)
    .set({ ...toColumns(data), updatedAt: new Date() })
    // `deleted_at is null` in the WHERE, not just the id: a soft-deleted row is a mistaken entry, and
    // editing it back into existence would resurrect whatever the soft delete was resolving.
    .where(and(eq(customers.id, data.id), isNull(customers.deletedAt)))
    .returning({ id: customers.id, name: customers.name })

  const row = updated[0]
  if (row === undefined) return err(CUSTOMER_NOT_FOUND)

  revalidatePath('/customers')
  revalidatePath(`/customers/${row.id}`)
  // The account name and its suspended standing are rendered on the property list and on every
  // property record, from those screens' own queries. An account suspended here that still reads
  // "active" on the address list is a crew about to do unpaid work.
  revalidatePath('/properties')
  return ok({ customerId: row.id, name: row.name })
}

// ---------------------------------------------------------------------------
// The form's entry point
// ---------------------------------------------------------------------------

/** What `useActionState` holds between attempts. The error branch only — a success redirects. */
export type CustomerFormState = {
  result?: Result<CustomerMutationResult>
}

/**
 * THE FORM'S ACTION, and the reason the form works with JavaScript disabled.
 *
 * FormData is interpreted HERE, on the server, rather than assembled into an object by the client
 * component. That ordering is the whole progressive-enhancement story: a native form POST delivers
 * FormData and nothing else, so an action that expected a pre-built object would only ever work once
 * the bundle had loaded.
 *
 * Every value arrives as a string (or null for an absent key) and NOTHING is interpreted here —
 * `formData.get` feeds the schema directly, so the Zod parse remains the single place a raw string
 * becomes a typed value (ADR-0002).
 *
 * ON SUCCESS IT REDIRECTS to the customer record, so the owner who just opened an account lands on
 * the screen with the "Add property" button on it — which is what they are going to do next.
 * `redirect` throws a control-flow signal Next catches, so it sits outside any try/catch — hence it
 * is here rather than inside the two actions above, which stay directly callable and directly
 * testable.
 */
export async function submitCustomerForm(
  _previous: CustomerFormState,
  formData: FormData,
): Promise<CustomerFormState> {
  // `id` present means edit. Read from the form as a hidden field and NOT trusted as authority —
  // `updateCustomer` re-authorizes and the schema re-parses it as a uuid.
  const rawId = formData.get('id')
  const isEdit = typeof rawId === 'string' && rawId !== ''

  const input = {
    ...(isEdit ? { id: rawId } : {}),
    name: formData.get('name'),
    status: formData.get('status'),
    type: formData.get('type'),
    billingContactName: formData.get('billingContactName'),
    billingEmail: formData.get('billingEmail'),
    billingPhone: formData.get('billingPhone'),
    billingAddressLine1: formData.get('billingAddressLine1'),
    billingAddressLine2: formData.get('billingAddressLine2'),
    billingCity: formData.get('billingCity'),
    billingState: formData.get('billingState'),
    billingPostalCode: formData.get('billingPostalCode'),
    terms: formData.get('terms'),
    invoiceDeliveryMethod: formData.get('invoiceDeliveryMethod'),
    customerSince: formData.get('customerSince'),
    taxExemptCertificate: formData.get('taxExemptCertificate'),
  }

  const result = isEdit ? await updateCustomer(input) : await createCustomer(input)
  if (!result.ok) return { result }

  // Outside any try/catch: `redirect` signals by throwing, and catching it would render the form
  // again on a successful save.
  redirect(`/customers/${result.data.customerId}`)
}
