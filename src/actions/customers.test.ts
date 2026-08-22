// Server Action tests for the customer record (TURF-009).
//
// WHY THE DATABASE AND next/cache ARE MOCKED — same reasoning as equipment.test.ts and visits.test.ts.
// The session provider is denyAllSessionProvider, so nothing reaches a real query. The mock is a
// recording double over Drizzle's builder chain, enough to observe WHICH statements an action issues,
// in what order, and with what values.
//
// THE GUARD TESTS ARE THE POINT. Each one fails if `requirePermission` is removed from its action,
// because the denyAll provider means an unguarded action would proceed to the database and return
// something other than a FORBIDDEN/UNAUTHENTICATED Result. `customer:write` is a permission crew
// CANNOT hold — a module-load invariant in src/lib/auth/roles.ts throws at import if it is ever granted
// — so these guards are the only thing standing between a public URL and the book of business.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Session } from '@/lib/auth'
import type { Result } from '@/lib/result'

type Recorded = { kind: string; values?: unknown }

const recorded: Recorded[] = []

/** Rows the next insert/update `.returning()` should yield. */
let returningQueue: unknown[][] = []

const NEW_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'

function nextReturning(): unknown[] {
  return returningQueue.shift() ?? [{ id: NEW_ID, name: 'Ridgeline Commons HOA' }]
}

function makeDb() {
  return {
    select: () => {
      recorded.push({ kind: 'select' })
      const builder: Record<string, unknown> = {}
      for (const method of ['from', 'leftJoin', 'where', 'orderBy', 'limit', 'groupBy']) {
        builder[method] = () => builder
      }
      builder.then = (resolve: (rows: unknown[]) => unknown) => Promise.resolve([]).then(resolve)
      return builder
    },
    insert: () => ({
      values: (values: unknown) => {
        recorded.push({ kind: 'insert', values })
        return { returning: () => Promise.resolve(nextReturning()) }
      },
    }),
    update: () => ({
      set: (values: unknown) => {
        recorded.push({ kind: 'update', values })
        return { where: () => ({ returning: () => Promise.resolve(nextReturning()) }) }
      },
    }),
  }
}

vi.mock('@/db/client', () => ({ db: makeDb() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
// `redirect` throws a control-flow signal in the real framework. Stubbed as a recognisable throw so a
// test can assert that a SUCCESSFUL form submit redirects rather than returning a state.
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`)
  },
}))

const { resetSessionProvider, setSessionProvider } = await import('@/auth/session-provider')
const { createCustomer, submitCustomerForm, updateCustomer } = await import('./customers')
const { revalidatePath } = await import('next/cache')

/** An office session, for the tests that need the guard to PASS. */
function officeSession(): Session {
  return {
    userId: '55555555-5555-4555-8555-555555555555',
    email: 'owner@example.com',
    name: 'Owner',
    role: 'office',
    assignedCrew: null,
    expiresAt: new Date(Date.now() + 86_400_000),
  }
}

/** A crew session — the role that must never reach any action in this file. */
function crewSession(): Session {
  return {
    userId: '66666666-6666-4666-8666-666666666666',
    email: 'crew2@example.com',
    name: 'Crew 2 Lead',
    role: 'crew',
    assignedCrew: 'Crew 2',
    expiresAt: new Date(Date.now() + 86_400_000),
  }
}

function signIn(session: Session): void {
  setSessionProvider({
    async getSession() {
      return session
    },
  })
}

beforeEach(() => {
  recorded.length = 0
  returningQueue = []
  // The default provider is denyAllSessionProvider, which is the honest production state today.
  resetSessionProvider()
})

afterEach(() => {
  vi.mocked(revalidatePath).mockClear()
  resetSessionProvider()
})

/** A valid minimal payload. The name is the only required field — see the schema. */
function minimal(overrides: Record<string, unknown> = {}) {
  return { name: 'Ridgeline Commons HOA', ...overrides }
}

function errorOf<T>(result: Result<T>) {
  if (result.ok) throw new Error('Expected a failure Result, got a success.')
  return result.error
}

// ---------------------------------------------------------------------------
// 1. THE GUARD — the first statement of every action
// ---------------------------------------------------------------------------

describe('authorization comes first, before validation', () => {
  it('refuses createCustomer with no session and touches no table', async () => {
    const result = await createCustomer(minimal())

    expect(result.ok).toBe(false)
    // No insert, no select. A Server Action is a public URL (ADR-0002) and this is what stops an
    // unauthenticated POST from opening an account.
    expect(recorded).toEqual([])
  })

  it('refuses updateCustomer with no session and touches no table', async () => {
    const result = await updateCustomer({ ...minimal(), id: NEW_ID })

    expect(result.ok).toBe(false)
    expect(recorded).toEqual([])
  })

  it('refuses a submitted form with no session, returning a state rather than redirecting', async () => {
    const formData = new FormData()
    formData.set('name', 'Ridgeline Commons HOA')

    const state = await submitCustomerForm({}, formData)

    expect(state.result?.ok).toBe(false)
    expect(recorded).toEqual([])
  })

  it('refuses a CREW session, which must never write the book of business', async () => {
    // `customer:write` is in CREW_FORBIDDEN_PERMISSIONS (src/lib/auth/roles.ts), enforced by a
    // module-load invariant that throws if it is ever granted. This is the same rule checked at the
    // boundary: a signed-in crew tablet POSTing at this URL gets a denial, not an account.
    signIn(crewSession())

    const created = await createCustomer(minimal())
    const updated = await updateCustomer({ ...minimal(), id: NEW_ID })

    expect(created.ok).toBe(false)
    expect(updated.ok).toBe(false)
    expect(recorded).toEqual([])
  })

  it('does NOT leak which fields exist when denying an invalid payload', async () => {
    // THE REASON THE ORDER IS AUTHORIZE-THEN-VALIDATE. An unauthenticated caller POSTing garbage must
    // learn nothing about the schema — a VALIDATION_FAILED with field errors would enumerate the form
    // for them. Both payloads must fail identically.
    const denied = errorOf(await createCustomer({ nonsense: true }))
    const alsoDenied = errorOf(await createCustomer(minimal()))

    expect(denied.code).toBe(alsoDenied.code)
    expect(denied.fields).toBeUndefined()
    expect(denied.code).not.toBe('VALIDATION_FAILED')
  })
})

// ---------------------------------------------------------------------------
// 2. Validation, once the guard passes
// ---------------------------------------------------------------------------

describe('with an office session', () => {
  beforeEach(() => {
    signIn(officeSession())
  })

  it('creates an account from a name alone', async () => {
    // The whole design of the form: the owner takes a call and needs the account to exist before an
    // address can hang off it.
    const result = await createCustomer(minimal())

    expect(result.ok).toBe(true)
    expect(result.ok && result.data.customerId).toBe(NEW_ID)
    expect(recorded.map((entry) => entry.kind)).toEqual(['insert'])
  })

  it('never writes an email delivery method without an email address', async () => {
    // THE DEFECT GUARD. `invoice_delivery_method` defaults to 'email' in the column while
    // `customers_email_delivery_requires_email` forbids that with a null address — verified against the
    // live database, where a name-only insert genuinely fails the constraint. This asserts the values
    // that actually reach the INSERT are a row Postgres will accept, which is the thing a schema-level
    // test cannot see.
    await createCustomer(minimal())

    const insert = recorded.find((entry) => entry.kind === 'insert')
    const values = insert?.values as { invoiceDeliveryMethod: string; billingEmail: string | null }
    expect(values.invoiceDeliveryMethod).toBe('mail')
    expect(values.billingEmail).toBeNull()
  })

  it('writes email delivery when an address was given', async () => {
    await createCustomer(minimal({ billingEmail: 'gsturdivant@example.com' }))

    const insert = recorded.find((entry) => entry.kind === 'insert')
    const values = insert?.values as { invoiceDeliveryMethod: string; billingEmail: string }
    expect(values.invoiceDeliveryMethod).toBe('email')
    expect(values.billingEmail).toBe('gsturdivant@example.com')
  })

  it('rejects a blank name with an inline field error and no write', async () => {
    const error = errorOf(await createCustomer(minimal({ name: '   ' })))

    expect(error.code).toBe('VALIDATION_FAILED')
    expect(error.fields?.name).toBeTruthy()
    expect(recorded).toEqual([])
  })

  it('rejects an explicit email delivery with no address, inline against the email field', async () => {
    const error = errorOf(
      await createCustomer(minimal({ invoiceDeliveryMethod: 'email', billingEmail: '' })),
    )

    expect(error.code).toBe('VALIDATION_FAILED')
    // Inline against the input the operator has to change, not a form-level banner (ADR-0003 §1).
    expect(error.fields?.billingEmail).toBeTruthy()
    expect(recorded).toEqual([])
  })

  it('rejects a tax certificate on a residential account with no write', async () => {
    const error = errorOf(
      await createCustomer(minimal({ type: 'residential', taxExemptCertificate: 'IN-ST-105' })),
    )

    expect(error.code).toBe('VALIDATION_FAILED')
    expect(error.fields?.taxExemptCertificate).toBeTruthy()
    expect(recorded).toEqual([])
  })

  it('rejects a status outside the enum', async () => {
    // The picker offers three options; this is what stops a fourth arriving by hand-made POST.
    const error = errorOf(await createCustomer(minimal({ status: 'archived' })))
    expect(error.code).toBe('VALIDATION_FAILED')
    expect(recorded).toEqual([])
  })

  it('maps every form field onto a column', async () => {
    await createCustomer(
      minimal({
        status: 'suspended',
        type: 'government',
        billingContactName: 'Accounts Payable',
        billingEmail: 'AP@Example.com',
        billingPhone: '(317) 555-0170',
        billingAddressLine1: '1 Civic Center Dr',
        billingCity: 'Westfield',
        billingState: 'in',
        billingPostalCode: '46074',
        terms: 'net_60',
        invoiceDeliveryMethod: 'email',
        customerSince: '2023-01-09',
        taxExemptCertificate: 'IN-ST-105-0042871',
      }),
    )

    const values = recorded.find((entry) => entry.kind === 'insert')?.values as Record<
      string,
      unknown
    >
    expect(values.status).toBe('suspended')
    expect(values.type).toBe('government')
    // The parse's normalisations survive into the write: lower-cased email, upper-cased state.
    expect(values.billingEmail).toBe('ap@example.com')
    expect(values.billingState).toBe('IN')
    // Phone punctuation is deliberately NOT normalised — it is what the owner reads back.
    expect(values.billingPhone).toBe('(317) 555-0170')
    expect(values.terms).toBe('net_60')
    expect(values.customerSince).toBe('2023-01-09')
    expect(values.taxExemptCertificate).toBe('IN-ST-105-0042871')
  })

  it('revalidates the list after a create', async () => {
    await createCustomer(minimal())
    expect(revalidatePath).toHaveBeenCalledWith('/customers')
  })
})

// ---------------------------------------------------------------------------
// 3. Editing — including the write that stops a crew doing unpaid work
// ---------------------------------------------------------------------------

describe('updateCustomer', () => {
  beforeEach(() => {
    signIn(officeSession())
  })

  it('rejects a non-uuid id with no write', async () => {
    // Re-parsed rather than trusted from the hidden field, which is exactly as trustworthy as a query
    // parameter.
    const error = errorOf(await updateCustomer({ ...minimal(), id: 'not-a-uuid' }))

    expect(error.code).toBe('VALIDATION_FAILED')
    expect(recorded).toEqual([])
  })

  it('returns CUSTOMER_NOT_FOUND when the update matches no row', async () => {
    // An id that is well-formed but absent, or soft-deleted — the WHERE carries `deleted_at is null`, so
    // editing a soft-deleted row back into existence is not possible.
    returningQueue.push([])

    const error = errorOf(await updateCustomer({ ...minimal(), id: NEW_ID }))

    expect(error.code).toBe('CUSTOMER_NOT_FOUND')
    // Deliberately says nothing about whether the row is absent or deleted: a distinguishable message
    // lets a caller enumerate customer ids.
    expect(error.message).toBe('That account could not be found.')
  })

  it('suspends an account and stamps updated_at', async () => {
    // THE HIGHEST-CONSEQUENCE WRITE IN SLICE 1. The field screen hard-blocks work at a suspended
    // account's properties (docs/domain-rules.md §5), so this is what stops a crew doing unpaid work.
    const result = await updateCustomer({
      ...minimal({ status: 'suspended', invoiceDeliveryMethod: 'mail' }),
      id: NEW_ID,
    })

    expect(result.ok).toBe(true)
    const values = recorded.find((entry) => entry.kind === 'update')?.values as Record<
      string,
      unknown
    >
    expect(values.status).toBe('suspended')
    expect(values.updatedAt).toBeInstanceOf(Date)
  })

  it('reinstates a suspended account in one save', async () => {
    // Why status is a plain picker rather than a one-way "Suspend" button: whoever took the payment must
    // be able to undo it.
    const result = await updateCustomer({
      ...minimal({ status: 'active', billingEmail: 'ap@example.com' }),
      id: NEW_ID,
    })
    expect(result.ok).toBe(true)
  })

  it('closes an account without deleting it', async () => {
    // `inactive` keeps the record and its invoice history, which is why there is no delete action at
    // all: a customer anchors financial and legal records.
    const result = await updateCustomer({
      ...minimal({ status: 'inactive', invoiceDeliveryMethod: 'mail' }),
      id: NEW_ID,
    })
    expect(result.ok).toBe(true)
    const values = recorded.find((entry) => entry.kind === 'update')?.values as Record<
      string,
      unknown
    >
    expect(values.status).toBe('inactive')
    // Nothing sets deleted_at. Closing is a status, not a soft delete.
    expect(values.deletedAt).toBeUndefined()
  })

  it('revalidates the record, the list, AND the property list', async () => {
    await updateCustomer({ ...minimal({ invoiceDeliveryMethod: 'mail' }), id: NEW_ID })

    expect(revalidatePath).toHaveBeenCalledWith('/customers')
    expect(revalidatePath).toHaveBeenCalledWith(`/customers/${NEW_ID}`)
    // THE ONE THAT MATTERS. The account name and its suspended standing are rendered on the property
    // list from that screen's own query — an account suspended here that still reads "active" on the
    // address list is a crew about to do unpaid work.
    expect(revalidatePath).toHaveBeenCalledWith('/properties')
  })
})

// ---------------------------------------------------------------------------
// 4. The form entry point — progressive enhancement
// ---------------------------------------------------------------------------

describe('submitCustomerForm', () => {
  beforeEach(() => {
    signIn(officeSession())
  })

  it('creates from FormData and redirects to the new record', async () => {
    // FormData is interpreted on the SERVER, which is the whole progressive-enhancement story: a native
    // form POST delivers FormData and nothing else.
    const formData = new FormData()
    formData.set('name', 'Ridgeline Commons HOA')

    // `redirect` signals by throwing, so a successful submit never returns a state.
    await expect(submitCustomerForm({}, formData)).rejects.toThrow(
      `NEXT_REDIRECT:/customers/${NEW_ID}`,
    )
    expect(recorded.map((entry) => entry.kind)).toEqual(['insert'])
  })

  it('redirects to the record rather than the list, because adding a property is what comes next', async () => {
    const formData = new FormData()
    formData.set('name', 'Brand New Account')

    await expect(submitCustomerForm({}, formData)).rejects.toThrow(`/customers/${NEW_ID}`)
  })

  it('treats a present id as an edit', async () => {
    const formData = new FormData()
    formData.set('id', NEW_ID)
    formData.set('name', 'Renamed Account')
    formData.set('invoiceDeliveryMethod', 'mail')

    await expect(submitCustomerForm({}, formData)).rejects.toThrow('NEXT_REDIRECT')
    expect(recorded.map((entry) => entry.kind)).toEqual(['update'])
  })

  it('treats an empty id as a create, not an edit of nothing', async () => {
    // A create form that rendered `<input type="hidden" name="id" value="">` must not become an update
    // with a blank id.
    const formData = new FormData()
    formData.set('id', '')
    formData.set('name', 'Ridgeline Commons HOA')

    await expect(submitCustomerForm({}, formData)).rejects.toThrow('NEXT_REDIRECT')
    expect(recorded.map((entry) => entry.kind)).toEqual(['insert'])
  })

  it('returns the failure state without redirecting when validation fails', async () => {
    const formData = new FormData()
    formData.set('name', '')

    const state = await submitCustomerForm({}, formData)

    // A returned state rather than a throw, so `useActionState` can render each message inline against
    // its input and keep every other typed value.
    expect(state.result?.ok).toBe(false)
    expect(state.result && !state.result.ok && state.result.error.fields?.name).toBeTruthy()
    expect(recorded).toEqual([])
  })

  it('handles an absent checkbox-style key as null rather than the string "null"', async () => {
    // `formData.get` returns null for a key the form did not send — every optional field goes through a
    // `.nullish()` pipeline for exactly that reason.
    const formData = new FormData()
    formData.set('name', 'Ridgeline Commons HOA')

    await expect(submitCustomerForm({}, formData)).rejects.toThrow('NEXT_REDIRECT')

    const values = recorded.find((entry) => entry.kind === 'insert')?.values as Record<
      string,
      unknown
    >
    expect(values.billingEmail).toBeNull()
    expect(values.billingPhone).toBeNull()
    expect(values.taxExemptCertificate).toBeNull()
  })
})
