// Server Action tests for the property write path (TURF-002, TURF-010).
//
// THE GUARD TESTS ARE THE POINT, and they are the reason this file exists at all. `property:write`
// sat in the permission vocabulary consumed by nothing until this ticket, so nothing had ever
// asserted that the write path is closed to crew. Each test below fails if `requirePermission` is
// removed from its action: the caller would proceed to the mocked database and return `ok` instead
// of a FORBIDDEN Result. TURF-002's criterion is "office users can edit notes; crew can only read",
// and this is where that is enforced rather than by the absence of a button.
//
// WHY THE DATABASE AND next/cache ARE MOCKED — same reasoning as equipment.test.ts. There is no
// Postgres in this environment, so the mock is a recording double over Drizzle's builder chain,
// enough to observe WHICH statements an action issues, in what order, and with what values.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Session } from '@/lib/auth'
import type { Result } from '@/lib/result'

type Recorded = { kind: string; values?: unknown }

const recorded: Recorded[] = []

/** Rows the next select should yield, queued in call order. */
let selectQueue: unknown[][] = []
/** Rows the next insert/update `.returning()` should yield. */
let returningQueue: unknown[][] = []

function nextSelect(): unknown[] {
  return selectQueue.shift() ?? []
}

function nextReturning(): unknown[] {
  return returningQueue.shift() ?? [{ id: PROPERTY_ID, addressLine1: '1418 Kestrel Ridge Ln' }]
}

function selectBuilder(): Record<string, unknown> {
  const builder: Record<string, unknown> = {}
  for (const method of ['from', 'leftJoin', 'where', 'orderBy', 'limit']) {
    builder[method] = () => builder
  }
  builder.then = (resolve: (rows: unknown[]) => unknown) =>
    Promise.resolve(nextSelect()).then(resolve)
  return builder
}

function makeDb() {
  return {
    select: () => {
      recorded.push({ kind: 'select' })
      return selectBuilder()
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
// `redirect` throws a control-flow signal in the real framework. Stubbed as a recognisable throw so
// a test can assert that a SUCCESSFUL form submit redirects rather than returning a state.
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`)
  },
}))

const { resetSessionProvider, setSessionProvider } = await import('@/auth/session-provider')
const { createProperty, submitCrewNotesForm, submitPropertyForm, updateCrewNotes, updateProperty } =
  await import('./properties')

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const PROPERTY_ID = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d'
const CUSTOMER_ID = '3f1c0b0e-7b3a-4c2a-8d1e-9a0b1c2d3e4f'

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

const CREATE_INPUT = {
  customerId: CUSTOMER_ID,
  addressLine1: '1530 Thistledown Ct',
  city: 'Larkhaven',
  state: 'IN',
  postalCode: '46074',
}

/** The customer-exists select that `validateCustomer` issues before every full write. */
function customerFound(): void {
  selectQueue.push([{ id: CUSTOMER_ID }])
}

function formDataFrom(entries: Record<string, string>): FormData {
  const data = new FormData()
  for (const [key, value] of Object.entries(entries)) data.append(key, value)
  return data
}

/** The error branch, or a thrown test failure. Takes `undefined` because a form state's `result` is
 *  optional — an absent result is itself a failure of the assertion, not a passing case. */
function expectFailure<T>(result: Result<T> | undefined) {
  if (result === undefined) throw new Error('Expected a result, got none.')
  if (result.ok) throw new Error('Expected the action to fail.')
  return result.error
}

function expectSuccess<T>(result: Result<T> | undefined): T {
  if (result === undefined) throw new Error('Expected a result, got none.')
  if (!result.ok) throw new Error(`Expected success, got ${result.error.code}.`)
  return result.data
}

/** The values passed to the last recorded insert or update. */
function lastWrite(): Record<string, unknown> {
  const write = [...recorded].reverse().find((r) => r.kind === 'insert' || r.kind === 'update')
  if (write === undefined) throw new Error('No write was recorded.')
  return write.values as Record<string, unknown>
}

beforeEach(() => {
  recorded.length = 0
  selectQueue = []
  returningQueue = []
})

afterEach(() => {
  resetSessionProvider()
})

// ---------------------------------------------------------------------------
// Authorization — every action, both denial paths
// ---------------------------------------------------------------------------

describe('every property action denies an unauthenticated caller', () => {
  // No session provider is set, so the default denyAll provider answers. An action missing its
  // guard would fall through to the mocked database and return ok.
  const cases: [string, () => Promise<Result<unknown>>][] = [
    ['createProperty', () => createProperty(CREATE_INPUT)],
    ['updateProperty', () => updateProperty({ id: PROPERTY_ID, ...CREATE_INPUT })],
    ['updateCrewNotes', () => updateCrewNotes({ id: PROPERTY_ID, crewNotes: 'note' })],
  ]

  for (const [name, run] of cases) {
    it(`${name} refuses and touches no table`, async () => {
      const error = expectFailure(await run())
      expect(['UNAUTHENTICATED', 'FORBIDDEN']).toContain(error.code)
      // The guard is the FIRST statement, so nothing reached the database — not even the
      // customer-exists read. A validation error here would mean the parse ran first, which leaks
      // which fields exist to an unauthenticated prober.
      expect(recorded).toEqual([])
    })
  }
})

describe('every property action denies a crew caller', () => {
  // `property:write` is in CREW_FORBIDDEN_PERMISSIONS (src/lib/auth/roles.ts), so granting it to
  // crew throws at module load and the app will not boot. This asserts the actions actually consume
  // that permission — until this ticket, nothing did.
  beforeEach(() => {
    signIn(crewSession())
  })

  const cases: [string, () => Promise<Result<unknown>>][] = [
    ['createProperty', () => createProperty(CREATE_INPUT)],
    ['updateProperty', () => updateProperty({ id: PROPERTY_ID, ...CREATE_INPUT })],
    ['updateCrewNotes', () => updateCrewNotes({ id: PROPERTY_ID, crewNotes: 'note' })],
  ]

  for (const [name, run] of cases) {
    it(`${name} refuses a crew session and touches no table`, async () => {
      const error = expectFailure(await run())
      expect(error.code).toBe('FORBIDDEN')
      expect(recorded).toEqual([])
    })
  }

  it('refuses the crew-note edit even with a perfectly valid payload — TURF-002', async () => {
    // The criterion in one test: crew reads the standing notes on the field screen and cannot change
    // them. A hand-made POST from a crew tablet is the threat model, not a hidden button.
    const error = expectFailure(
      await updateCrewNotes({ id: PROPERTY_ID, crewNotes: 'Gate code is 0000' }),
    )
    expect(error.code).toBe('FORBIDDEN')
    expect(recorded).toEqual([])
  })

  it('refuses the form entry points too, so progressive enhancement is not a bypass', async () => {
    const formState = await submitPropertyForm({}, formDataFrom(CREATE_INPUT))
    expect(expectFailure(formState.result).code).toBe('FORBIDDEN')

    const noteState = await submitCrewNotesForm(
      {},
      formDataFrom({ id: PROPERTY_ID, crewNotes: 'note' }),
    )
    expect(noteState.isSaved).toBeUndefined()
    expect(expectFailure(noteState.result).code).toBe('FORBIDDEN')
  })
})

// ---------------------------------------------------------------------------
// The order the module documents: authorize, then parse, then check, then write
// ---------------------------------------------------------------------------

describe('validation happens at the boundary, after authorization', () => {
  beforeEach(() => {
    signIn(officeSession())
  })

  it('returns inline field errors rather than reaching the database', async () => {
    const error = expectFailure(await createProperty({ ...CREATE_INPUT, postalCode: 'nope' }))
    expect(error.code).toBe('VALIDATION_FAILED')
    expect(error.fields?.postalCode).toMatch(/five-digit/i)
    expect(recorded).toEqual([])
  })

  it('refuses a create whose account does not exist, with the error on the account field', async () => {
    // The rule the schema cannot enforce: it has an id and needs a row. Left to the database this
    // would be a foreign-key violation, which ADR-0003 surfaces as a 500 through an error boundary.
    selectQueue.push([])
    const error = expectFailure(await createProperty(CREATE_INPUT))
    expect(error.code).toBe('CUSTOMER_NOT_FOUND')
    expect(error.fields?.customerId).toBeDefined()
    // The customer was read; nothing was written.
    expect(recorded.map((r) => r.kind)).toEqual(['select'])
  })

  it('refuses an update against a property that is absent or soft-deleted', async () => {
    customerFound()
    returningQueue.push([])
    const error = expectFailure(await updateProperty({ id: PROPERTY_ID, ...CREATE_INPUT }))
    expect(error.code).toBe('PROPERTY_NOT_FOUND')
    // Deliberately says nothing about which of the two it was — a distinguishable message lets a
    // caller enumerate property ids.
    expect(error.message).not.toMatch(/deleted/i)
  })
})

describe('createProperty writes what the form sent and no coordinates', () => {
  beforeEach(() => {
    signIn(officeSession())
  })

  it('inserts the address and returns the new id', async () => {
    customerFound()
    const data = expectSuccess(await createProperty(CREATE_INPUT))
    expect(data.propertyId).toBe(PROPERTY_ID)
    expect(lastWrite()).toMatchObject({
      customerId: CUSTOMER_ID,
      addressLine1: '1530 Thistledown Ct',
      city: 'Larkhaven',
      state: 'IN',
      postalCode: '46074',
      type: 'residential',
    })
  })

  it('writes none of the four geocode columns — TURF-010 defers geocoding', async () => {
    // They move as one unit under `properties_geocode_complete`, so writing a latitude without a
    // `geocoded_at` would be a constraint violation. The US Census adapter is deliberately not
    // called from here.
    customerFound()
    await createProperty(CREATE_INPUT)
    const written = lastWrite()
    expect(written).not.toHaveProperty('latitude')
    expect(written).not.toHaveProperty('longitude')
    expect(written).not.toHaveProperty('geocodedAt')
    expect(written).not.toHaveProperty('geocodeSource')
  })

  it('does not set a route position, leaving the column default', async () => {
    // Manual route sequencing (ADR-0009) is set on the route sheet where the whole day is visible.
    // Guessing a position here would insert a new property at a place in the route nobody chose.
    customerFound()
    await createProperty(CREATE_INPUT)
    expect(lastWrite()).not.toHaveProperty('routeSortOrder')
  })

  it('stores the standing notes with their newlines intact', async () => {
    customerFound()
    await createProperty({
      ...CREATE_INPUT,
      crewNotes: 'Gate code 4417#\r\n\r\nDog is friendly but escapes',
    })
    expect(lastWrite().crewNotes).toBe('Gate code 4417#\n\nDog is friendly but escapes')
  })

  it('stores the three high-stakes flags as booleans', async () => {
    customerFound()
    await createProperty({ ...CREATE_INPUT, requiresAccessCode: 'on', isNoSalt: 'on' })
    expect(lastWrite()).toMatchObject({
      requiresAccessCode: true,
      hasAnimalWarning: false,
      isNoSalt: true,
    })
  })

  it('stores what is permitted instead of salt', async () => {
    // TURF-028 (a). `toColumns` is the one place create and edit agree about storage, so a field
    // missing from it is a field the form collects and silently drops — which for this column means
    // the office records a permission the crew never sees.
    customerFound()
    await createProperty({
      ...CREATE_INPUT,
      isNoSalt: 'on',
      noSaltAlternative: 'pet_safe_deicer_ok',
    })
    expect(lastWrite()).toMatchObject({
      isNoSalt: true,
      noSaltAlternative: 'pet_safe_deicer_ok',
    })
  })

  it('writes none when no alternative is chosen, matching the column default', async () => {
    customerFound()
    await createProperty({ ...CREATE_INPUT })
    expect(lastWrite()).toMatchObject({ isNoSalt: false, noSaltAlternative: 'none' })
  })
})

// ---------------------------------------------------------------------------
// The inline note editor — the narrow write
// ---------------------------------------------------------------------------

describe('updateCrewNotes writes ONLY the notes column', () => {
  beforeEach(() => {
    signIn(officeSession())
  })

  it('sets crew_notes and updated_at and nothing else', async () => {
    // The reason this action exists rather than routing the inline editor through updateProperty: a
    // two-column write cannot blank the address, the ZIP, the turf area or the three flags.
    expectSuccess(await updateCrewNotes({ id: PROPERTY_ID, crewNotes: 'Dog escapes' }))
    expect(Object.keys(lastWrite()).sort()).toEqual(['crewNotes', 'updatedAt'])
  })

  it('issues no customer read — the account is not part of this edit', async () => {
    await updateCrewNotes({ id: PROPERTY_ID, crewNotes: 'Dog escapes' })
    expect(recorded.map((r) => r.kind)).toEqual(['update'])
  })

  it('preserves the blank line between two notes', async () => {
    await updateCrewNotes({
      id: PROPERTY_ID,
      crewNotes: 'Steep slope in back, use the push mower\n\nGate code 4417',
    })
    expect(lastWrite().crewNotes).toBe(
      'Steep slope in back, use the push mower\n\nGate code 4417',
    )
  })

  it('clears the notes to null when the textarea is emptied', async () => {
    // Allowed on purpose: a gate code the homeowner has changed is worse than none.
    await updateCrewNotes({ id: PROPERTY_ID, crewNotes: '   ' })
    expect(lastWrite().crewNotes).toBeNull()
  })

  it('rejects a non-uuid id with a field error, not a database error', async () => {
    const error = expectFailure(await updateCrewNotes({ id: 'all', crewNotes: 'x' }))
    expect(error.code).toBe('VALIDATION_FAILED')
    expect(recorded).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// The form entry points
// ---------------------------------------------------------------------------

describe('submitPropertyForm', () => {
  beforeEach(() => {
    signIn(officeSession())
  })

  it('creates when no id is present, and redirects to the new record', async () => {
    customerFound()
    // TURF-010: on success, redirect to the property detail screen.
    await expect(submitPropertyForm({}, formDataFrom(CREATE_INPUT))).rejects.toThrow(
      `NEXT_REDIRECT:/properties/${PROPERTY_ID}`,
    )
    expect(recorded.some((r) => r.kind === 'insert')).toBe(true)
  })

  it('updates when an id is present, and does not insert', async () => {
    customerFound()
    await expect(
      submitPropertyForm({}, formDataFrom({ id: PROPERTY_ID, ...CREATE_INPUT })),
    ).rejects.toThrow('NEXT_REDIRECT:')
    expect(recorded.some((r) => r.kind === 'insert')).toBe(false)
    expect(recorded.some((r) => r.kind === 'update')).toBe(true)
  })

  it('reads unchecked checkboxes as absent keys, which is how HTML submits them', async () => {
    customerFound()
    await expect(
      submitPropertyForm({}, formDataFrom({ ...CREATE_INPUT, isNoSalt: 'on' })),
    ).rejects.toThrow('NEXT_REDIRECT:')
    expect(lastWrite()).toMatchObject({ isNoSalt: true, hasAnimalWarning: false })
  })

  it('returns the failure state instead of redirecting when the parse fails', async () => {
    const state = await submitPropertyForm({}, formDataFrom({ ...CREATE_INPUT, state: 'Indiana' }))
    expect(expectFailure(state.result).fields?.state).toBeDefined()
  })
})

describe('submitCrewNotesForm', () => {
  beforeEach(() => {
    signIn(officeSession())
  })

  it('reports a successful save without redirecting, so the editor stays in place', async () => {
    // The deliberate difference from the full form: an inline edit leaves the operator where they
    // were, so the success branch is a real state the island renders.
    const state = await submitCrewNotesForm(
      {},
      formDataFrom({ id: PROPERTY_ID, crewNotes: 'Dog escapes' }),
    )
    expect(state.isSaved).toBe(true)
    expect(expectSuccess(state.result))
      .toMatchObject({ propertyId: PROPERTY_ID })
  })

  it('does not report a save when the write failed', async () => {
    returningQueue.push([])
    const state = await submitCrewNotesForm(
      {},
      formDataFrom({ id: PROPERTY_ID, crewNotes: 'Dog escapes' }),
    )
    expect(state.isSaved).toBeUndefined()
    expect(expectFailure(state.result).code).toBe('PROPERTY_NOT_FOUND')
  })
})
