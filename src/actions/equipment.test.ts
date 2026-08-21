// Server Action tests for the fleet record (TURF-032).
//
// The ticket names three required tests: the action's AUTHORIZATION path, the PARENT-CYCLE
// rejection, and an e2e. The first two are here; the e2e is e2e/equipment.spec.ts.
//
// WHY THE DATABASE AND next/cache ARE MOCKED — same reasoning as visits.test.ts. There is no
// Postgres in this environment and the session provider is denyAllSessionProvider, so nothing
// reaches a real query. The mock is a recording double over Drizzle's builder chain, enough to
// observe WHICH statements an action issues and in what order.
//
// THE GUARD TESTS ARE THE POINT. Each one fails if `requirePermission` is removed from its action,
// because the denyAll provider means an unguarded action would proceed to the database and return
// something other than a FORBIDDEN/UNAUTHENTICATED Result.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Session } from '@/lib/auth'
import type { Result } from '@/lib/result'

type Recorded = { kind: string; values?: unknown }

const recorded: Recorded[] = []

/** Rows the next select should yield, queued in call order. */
let selectQueue: unknown[][] = []
/** Rows the next insert/update `.returning()` should yield. */
let returningQueue: unknown[][] = []
/** Thrown by the next write, to simulate a unique-constraint violation. */
let writeThrows: unknown = null

function nextSelect(): unknown[] {
  return selectQueue.shift() ?? []
}

function nextReturning(): unknown[] {
  return returningQueue.shift() ?? [{ id: NEW_ID, name: 'A machine', status: 'active' }]
}

function selectBuilder(): Record<string, unknown> {
  const builder: Record<string, unknown> = {}
  for (const method of ['from', 'leftJoin', 'where', 'orderBy', 'limit', 'groupBy']) {
    builder[method] = () => builder
  }
  builder.then = (resolve: (rows: unknown[]) => unknown) =>
    Promise.resolve(nextSelect()).then(resolve)
  return builder
}

function makeDb() {
  const client = {
    select: () => {
      recorded.push({ kind: 'select' })
      return selectBuilder()
    },
    insert: () => ({
      values: (values: unknown) => {
        recorded.push({ kind: 'insert', values })
        if (writeThrows !== null) {
          const toThrow = writeThrows
          writeThrows = null
          return { returning: () => Promise.reject(toThrow) }
        }
        return { returning: () => Promise.resolve(nextReturning()) }
      },
    }),
    update: () => ({
      set: (values: unknown) => {
        recorded.push({ kind: 'update', values })
        if (writeThrows !== null) {
          const toThrow = writeThrows
          writeThrows = null
          return { where: () => ({ returning: () => Promise.reject(toThrow) }) }
        }
        return { where: () => ({ returning: () => Promise.resolve(nextReturning()) }) }
      },
    }),
  }
  return client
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
const { createEquipment, detachFromCarrier, submitEquipmentForm, updateEquipment } = await import(
  './equipment'
)

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const NEW_ID = '11111111-1111-4111-8111-111111111111'
const TRAILER_ID = '22222222-2222-4222-8222-222222222222'
const TRIMMER_ID = '33333333-3333-4333-8333-333333333333'
const TRUCK_ID = '44444444-4444-4444-8444-444444444444'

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

/** A valid create payload — the used stander the ticket's failure story is about. */
const CREATE_INPUT = {
  name: 'Used 52 stander',
  category: 'mower_stander',
  status: 'active',
  deckWidthInches: '52',
  purchasePrice: '4200.00',
  purchaseDate: '2026-03-14',
}

/** A carrier row as `validateCarrier` selects it. */
function carrierRow(overrides: Record<string, unknown> = {}) {
  return {
    id: TRAILER_ID,
    category: 'trailer',
    parentEquipmentId: null,
    status: 'active',
    ...overrides,
  }
}

beforeEach(() => {
  recorded.length = 0
  selectQueue = []
  returningQueue = []
  writeThrows = null
  resetSessionProvider()
})

afterEach(() => {
  resetSessionProvider()
})

// ---------------------------------------------------------------------------
// 1. Authorization — the ticket's first required test
// ---------------------------------------------------------------------------

describe('every equipment action denies an unauthenticated caller', () => {
  // The default provider is denyAllSessionProvider, which is the honest production state today.
  // A Server Action is a public URL: this is the request an attacker actually sends.
  const cases: [string, () => Promise<Result<unknown>>][] = [
    ['createEquipment', () => createEquipment(CREATE_INPUT)],
    ['updateEquipment', () => updateEquipment({ ...CREATE_INPUT, id: NEW_ID })],
    ['detachFromCarrier', () => detachFromCarrier({ id: TRAILER_ID })],
  ]

  for (const [name, invoke] of cases) {
    it(`${name} returns an error Result and writes nothing`, async () => {
      const result = await invoke()
      if (result.ok) throw new Error(`${name} allowed an unauthenticated caller.`)
      expect(['UNAUTHENTICATED', 'FORBIDDEN']).toContain(result.error.code)
      // NOT A SINGLE STATEMENT. The guard is the first line of each action, so a denied caller
      // cannot even cause a read — which is what makes the ordering (authorize, then parse)
      // observable rather than merely stated in a comment.
      expect(recorded).toHaveLength(0)
    })
  }
})

describe('every equipment action denies a crew caller', () => {
  // Crew CANNOT hold `equipment:read:list` or `equipment:write` — it is in
  // CREW_FORBIDDEN_PERMISSIONS, so granting either throws at module load and the app will not
  // boot. This test asserts the consequence at the action.
  const cases: [string, () => Promise<Result<unknown>>][] = [
    ['createEquipment', () => createEquipment(CREATE_INPUT)],
    ['updateEquipment', () => updateEquipment({ ...CREATE_INPUT, id: NEW_ID })],
    ['detachFromCarrier', () => detachFromCarrier({ id: TRAILER_ID })],
  ]

  for (const [name, invoke] of cases) {
    it(`${name} refuses a signed-in crew member`, async () => {
      signIn(crewSession())
      const result = await invoke()
      if (result.ok) throw new Error(`${name} allowed a crew caller.`)
      expect(result.error.code).toBe('FORBIDDEN')
      expect(recorded).toHaveLength(0)
    })
  }

  it('refuses a crew caller BEFORE looking at the payload', async () => {
    signIn(crewSession())
    // Deliberately invalid input. If the action parsed first, the error would be
    // VALIDATION_FAILED and would disclose which fields exist to an unauthorized prober.
    const result = await createEquipment({ name: '', category: 'not-a-category' })
    if (result.ok) throw new Error('A crew caller was allowed.')
    expect(result.error.code).toBe('FORBIDDEN')
    expect(result.error.fields).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// 2. The parent cycle — the ticket's second required test
// ---------------------------------------------------------------------------

describe('the carrier relationship cannot form a cycle', () => {
  it('refuses a machine as its own carrier, at the schema boundary', async () => {
    signIn(officeSession())
    const result = await updateEquipment({
      ...CREATE_INPUT,
      id: NEW_ID,
      parentEquipmentId: NEW_ID,
    })
    if (result.ok) throw new Error('A machine was mounted on itself.')
    expect(result.error.code).toBe('VALIDATION_FAILED')
    // Inline against the carrier picker, so the operator is told which control to change.
    expect(result.error.fields?.parentEquipmentId).toMatch(/itself/i)
    // `equipment_no_self_parent` exists in the database, but a Server Action is a public URL — this
    // is the only layer that turns the hand-made POST into a readable message rather than a
    // constraint violation surfacing as a 500. Nothing was written or even read.
    expect(recorded).toHaveLength(0)
  })

  it('refuses a two-machine loop that the DB check CANNOT see', async () => {
    signIn(officeSession())
    // A → B → A. The schema states plainly that its per-row check cannot see a longer cycle and
    // nominates conduit's validation as the place to add the walk if nesting ever goes two deep —
    // and it can, because a carrier may itself have a carrier (a pusher box on a skid steer on a
    // trailer). So: mounting the TRAILER onto the TRUCK, where the truck already rides on the
    // trailer.
    selectQueue.push([carrierRow({ id: TRUCK_ID, category: 'truck', parentEquipmentId: TRAILER_ID })])

    const result = await updateEquipment({
      ...CREATE_INPUT,
      category: 'trailer',
      deckWidthInches: '',
      id: TRAILER_ID,
      parentEquipmentId: TRUCK_ID,
    })

    if (result.ok) throw new Error('A two-machine carrier loop was accepted.')
    expect(result.error.code).toBe('CARRIER_CYCLE')
    expect(result.error.fields?.parentEquipmentId).toBeTruthy()
    // One read to inspect the proposed carrier, and no write.
    expect(recorded.filter((entry) => entry.kind === 'update')).toHaveLength(0)
  })

  it('accepts a legitimate one-level carrier', async () => {
    signIn(officeSession())
    selectQueue.push([carrierRow()]) // the Mowing trailer, free-standing
    returningQueue.push([{ id: NEW_ID, name: 'Used 52 stander', status: 'active' }])

    const result = await createEquipment({ ...CREATE_INPUT, parentEquipmentId: TRAILER_ID })

    if (!result.ok) throw new Error(`A valid carrier was refused: ${result.error.code}`)
    expect(recorded.some((entry) => entry.kind === 'insert')).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// 3. Only a carrier may carry — the rule no constraint enforces
// ---------------------------------------------------------------------------

describe('only a truck, trailer or skid steer may be a carrier', () => {
  it('refuses a trimmer as a carrier', async () => {
    signIn(officeSession())
    selectQueue.push([carrierRow({ id: TRIMMER_ID, category: 'trimmer' })])

    const result = await createEquipment({ ...CREATE_INPUT, parentEquipmentId: TRIMMER_ID })

    if (result.ok) throw new Error('A trimmer was accepted as a carrier.')
    expect(result.error.code).toBe('CARRIER_NOT_A_CARRIER')
    // The picker never offers a trimmer, but the picker is not the boundary — Postgres would have
    // accepted this write, so this check is the only thing that refuses it.
    expect(recorded.filter((entry) => entry.kind === 'insert')).toHaveLength(0)
  })

  it('refuses a sold carrier', async () => {
    signIn(officeSession())
    // This year's plow cannot be mounted on the truck we sold.
    selectQueue.push([carrierRow({ status: 'sold' })])
    const result = await createEquipment({ ...CREATE_INPUT, parentEquipmentId: TRAILER_ID })
    if (result.ok) throw new Error('A sold carrier was accepted.')
    expect(result.error.code).toBe('CARRIER_NOT_IN_FLEET')
  })

  it('ACCEPTS a carrier that is in the shop', async () => {
    signIn(officeSession())
    // A truck in the shop still has its blade bolted to it, and that is the state the office most
    // needs to be able to record.
    selectQueue.push([carrierRow({ status: 'in_repair' })])
    returningQueue.push([{ id: NEW_ID, name: 'Used 52 stander', status: 'active' }])
    const result = await createEquipment({ ...CREATE_INPUT, parentEquipmentId: TRAILER_ID })
    expect(result.ok).toBe(true)
  })

  it('refuses a carrier id that matches no live row', async () => {
    signIn(officeSession())
    selectQueue.push([]) // nothing found
    const result = await createEquipment({ ...CREATE_INPUT, parentEquipmentId: TRAILER_ID })
    if (result.ok) throw new Error('A nonexistent carrier was accepted.')
    expect(result.error.code).toBe('CARRIER_NOT_FOUND')
  })
})

// ---------------------------------------------------------------------------
// 4. A null carrier is the ordinary case
// ---------------------------------------------------------------------------

describe('a free-standing machine is a first-class state', () => {
  it('writes a null carrier with NO carrier lookup at all', async () => {
    signIn(officeSession())
    returningQueue.push([{ id: NEW_ID, name: "9' V-plow", status: 'active' }])

    const result = await createEquipment({
      name: "9' V-plow",
      category: 'plow',
      status: 'active',
      // Absent, not empty — the plow is on a stand in the shop, which is the TRUE state in August
      // for both seeded plows (green-thumb, 2026-08-21).
    })

    if (!result.ok) throw new Error(`A free-standing plow was refused: ${result.error.code}`)
    // Zero selects: nothing to validate, so nothing is read. A form that treated null as a problem
    // would have had to look something up here.
    expect(recorded.filter((entry) => entry.kind === 'select')).toHaveLength(0)
    const insert = recorded.find((entry) => entry.kind === 'insert')
    expect((insert?.values as { parentEquipmentId?: unknown }).parentEquipmentId).toBeNull()
  })

  it('CLEARS an existing carrier when the empty option is submitted', async () => {
    signIn(officeSession())
    returningQueue.push([{ id: NEW_ID, name: "9' V-plow", status: 'active' }])

    // '' is what the "Nothing — free-standing" <option> submits. This is the April write: the blade
    // comes off the truck. A form that could only ever SET a parent would leave the record claiming
    // a plow is mounted in July.
    const result = await updateEquipment({
      id: NEW_ID,
      name: "9' V-plow",
      category: 'plow',
      status: 'active',
      parentEquipmentId: '',
    })

    if (!result.ok) throw new Error(`Clearing a carrier was refused: ${result.error.code}`)
    const update = recorded.find((entry) => entry.kind === 'update')
    expect((update?.values as { parentEquipmentId?: unknown }).parentEquipmentId).toBeNull()
    // No carrier lookup, because there is no carrier to look up.
    expect(recorded.filter((entry) => entry.kind === 'select')).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
// 5. The lifecycle, and the absence of a delete
// ---------------------------------------------------------------------------

describe('the lifecycle is settable and nothing is ever deleted', () => {
  for (const status of ['active', 'in_repair', 'sold', 'retired'] as const) {
    it(`accepts status "${status}"`, async () => {
      signIn(officeSession())
      returningQueue.push([{ id: NEW_ID, name: 'Leaf loader', status }])
      const result = await updateEquipment({
        id: NEW_ID,
        name: 'Leaf loader',
        category: 'leaf_loader',
        status,
      })
      if (!result.ok) throw new Error(`Status ${status} was refused: ${result.error.code}`)
      expect(result.data.status).toBe(status)
    })
  }

  it('exports no delete action', async () => {
    // A machine is never deleted because history joins to it —
    // `crew_equipment_assignments.equipment_id` is `on delete restrict` precisely because that row
    // is the evidence behind a right-sizing decision. Disposal is a STATUS. If this fails, someone
    // added a delete; read the schema's note on `deleted_at` vs `status` first.
    // Not named `module` — that identifier is reserved by @next/next/no-assign-module-variable.
    const actions = await import('./equipment')
    expect(Object.keys(actions).filter((name) => /delete|remove|destroy/i.test(name))).toEqual([])
  })

  it('defaults a new machine to active', async () => {
    signIn(officeSession())
    returningQueue.push([{ id: NEW_ID, name: 'Stihl trimmer', status: 'active' }])
    // A machine being added to the list is being added because it is in service.
    await createEquipment({ name: 'Stihl trimmer', category: 'trimmer' })
    const insert = recorded.find((entry) => entry.kind === 'insert')
    expect((insert?.values as { status?: unknown }).status).toBe('active')
  })
})

// ---------------------------------------------------------------------------
// 6. Validation at the boundary
// ---------------------------------------------------------------------------

describe('validation happens at the boundary, not in the database', () => {
  beforeEach(() => {
    signIn(officeSession())
  })

  it('refuses a blank name with an inline field error', async () => {
    // `equipment_name_not_blank` would reject "   " with an unreadable constraint error. Trimming
    // happens before the length check so the operator gets a sentence instead.
    const result = await createEquipment({ ...CREATE_INPUT, name: '   ' })
    if (result.ok) throw new Error('A blank name was accepted.')
    expect(result.error.code).toBe('VALIDATION_FAILED')
    expect(result.error.fields?.name).toBeTruthy()
    expect(recorded).toHaveLength(0)
  })

  it('refuses a category outside the 21', async () => {
    const result = await createEquipment({ ...CREATE_INPUT, category: 'plow_truck' })
    if (result.ok) throw new Error('An invented category was accepted.')
    expect(result.error.fields?.category).toBeTruthy()
  })

  it('refuses a deck width on a truck', async () => {
    // Mirrors `equipment_deck_width_mowers_only`. A 52-inch pickup truck is a data-entry error that
    // lands in the middle of the right-sizing report, which groups by (category, deck width) — so a
    // truck with a deck becomes a row in a mower comparison.
    const result = await createEquipment({
      name: 'Truck 3',
      category: 'truck',
      deckWidthInches: '52',
    })
    if (result.ok) throw new Error('A truck with a deck was accepted.')
    expect(result.error.fields?.deckWidthInches).toMatch(/mower/i)
  })

  it('accepts a mower WITH a deck', async () => {
    returningQueue.push([{ id: NEW_ID, name: 'Used 52 stander', status: 'active' }])
    const result = await createEquipment(CREATE_INPUT)
    if (!result.ok) throw new Error(`A mower with a deck was refused: ${result.error.code}`)
    const insert = recorded.find((entry) => entry.kind === 'insert')
    expect((insert?.values as { deckWidthInches?: unknown }).deckWidthInches).toBe(52)
  })

  it('converts money to bigint microdollars, never a float', async () => {
    returningQueue.push([{ id: NEW_ID, name: 'Used 52 stander', status: 'active' }])
    await createEquipment({ ...CREATE_INPUT, purchasePrice: '4200.00' })
    const insert = recorded.find((entry) => entry.kind === 'insert')
    // ADR-0005. 4200.00 as microdollars, exactly — a float here is a wrong fleet value.
    expect((insert?.values as { purchasePriceMicros?: unknown }).purchasePriceMicros).toBe(
      4_200_000_000n,
    )
  })

  it('keeps an omitted price null rather than storing zero', async () => {
    returningQueue.push([{ id: NEW_ID, name: 'Stihl trimmer', status: 'active' }])
    // The owner genuinely does not remember what a six-year-old trimmer cost, and a list that
    // refuses the trimmer is a list nobody keeps up to date.
    await createEquipment({ name: 'Stihl trimmer', category: 'trimmer', purchasePrice: '' })
    const insert = recorded.find((entry) => entry.kind === 'insert')
    expect((insert?.values as { purchasePriceMicros?: unknown }).purchasePriceMicros).toBeNull()
  })

  it('refuses a negative price', async () => {
    // Money is unsigned on an asset record; a credit belongs on a purchase document.
    const result = await createEquipment({ ...CREATE_INPUT, purchasePrice: '-100' })
    if (result.ok) throw new Error('A negative price was accepted.')
    expect(result.error.fields?.purchasePrice).toMatch(/negative/i)
  })

  it('gives a SPECIFIC message for every optional field, never a bare "Invalid input"', async () => {
    // REGRESSION GUARD, and it caught a real defect during this ticket. The optional fields were
    // first written as `z.union([z.literal(''), z.null(), realSchema])`. When the real branch fails,
    // Zod cannot know which union member the caller meant, so it discards every branch's message
    // and reports "Invalid input" — the operator typing "-100" into the price was told nothing
    // actionable. Each field is now one transform pipeline that owns its own messages.
    const cases: [string, Record<string, unknown>][] = [
      ['purchasePrice', { purchasePrice: '-100' }],
      ['purchasePrice', { purchasePrice: 'about four grand' }],
      ['purchaseDate', { purchaseDate: '14/03/2026' }],
      ['year', { year: '95' }],
      ['deckWidthInches', { deckWidthInches: '52.5' }],
      ['parentEquipmentId', { parentEquipmentId: 'not-a-uuid' }],
    ]

    for (const [field, override] of cases) {
      const result = await createEquipment({ ...CREATE_INPUT, ...override })
      if (result.ok) throw new Error(`${field} accepted ${JSON.stringify(override)}`)
      const message = result.error.fields?.[field]
      expect(message, `no message for ${field}`).toBeTruthy()
      expect(message, `${field} fell back to a generic message`).not.toMatch(/^Invalid input$/i)
    }
  })

  it('refuses a date that does not exist', async () => {
    const result = await createEquipment({ ...CREATE_INPUT, purchaseDate: '2026-02-30' })
    if (result.ok) throw new Error('February 30th was accepted.')
    expect(result.error.fields?.purchaseDate).toBeTruthy()
  })

  it('keeps a purchase date as a plain calendar string, with no timezone applied', async () => {
    returningQueue.push([{ id: NEW_ID, name: 'Used 52 stander', status: 'active' }])
    await createEquipment({ ...CREATE_INPUT, purchaseDate: '2026-03-14' })
    const insert = recorded.find((entry) => entry.kind === 'insert')
    // NOT a Date. Coercing would introduce a timezone the string never had, and a machine bought on
    // the 1st would land in the previous month for anyone west of UTC.
    expect((insert?.values as { purchaseDate?: unknown }).purchaseDate).toBe('2026-03-14')
  })

  it('refuses an implausible model year', async () => {
    const result = await createEquipment({ ...CREATE_INPUT, year: '0202' })
    if (result.ok) throw new Error('The year 202 was accepted.')
    expect(result.error.fields?.year).toBeTruthy()
  })

  it('accepts an antique tractor year — 1900 is a real floor in this trade', async () => {
    returningQueue.push([{ id: NEW_ID, name: 'Old Ford', status: 'active' }])
    const result = await createEquipment({ name: 'Old Ford', category: 'other', year: '1948' })
    expect(result.ok).toBe(true)
  })

  it('refuses a non-uuid id on update', async () => {
    const result = await updateEquipment({ ...CREATE_INPUT, id: 'not-a-uuid' })
    if (result.ok) throw new Error('A junk id was accepted.')
    expect(result.error.fields?.id).toBeTruthy()
  })
})

// ---------------------------------------------------------------------------
// 7. Duplicate names, and the missing row
// ---------------------------------------------------------------------------

describe('name collisions and missing rows', () => {
  beforeEach(() => {
    signIn(officeSession())
  })

  it('turns the unique violation into an inline field error', async () => {
    // `equipment_name_unique_ci` is case-insensitive and partial on `deleted_at is null`, so the
    // index is the authority rather than a pre-read — check-then-insert would race a concurrent
    // create anyway. "52 Stander" and "52 stander" are ONE machine to the operator, and two rows
    // would split its hours across both and make the before/after comparison meaningless.
    writeThrows = Object.assign(new Error('duplicate key'), { code: '23505' })
    const result = await createEquipment(CREATE_INPUT)
    if (result.ok) throw new Error('A duplicate name was accepted.')
    expect(result.error.code).toBe('EQUIPMENT_NAME_TAKEN')
    expect(result.error.fields?.name).toBeTruthy()
  })

  it('recognises the violation through Drizzle’s WRAPPED error, not just a bare one', async () => {
    // REGRESSION GUARD for a real defect this ticket's e2e caught. The bare-error test above passed
    // while production was broken, because the real throw is not shaped like it: Drizzle wraps the
    // driver error in a DrizzleQueryError carrying the query and params, and postgres-js's
    // PostgresError — the only object with `code: '23505'` — sits on `.cause`. The top-level object
    // has NO `code` at all (verified against the live database), so `error.code === '23505'` was
    // always false and a duplicate machine name became an unhandled 500 with no way forward.
    writeThrows = Object.assign(new Error('Failed query: insert into "equipment" ...'), {
      cause: Object.assign(new Error('duplicate key value violates unique constraint'), {
        code: '23505',
        constraint_name: 'equipment_name_unique_ci',
      }),
    })
    const result = await createEquipment(CREATE_INPUT)
    if (result.ok) throw new Error('A duplicate name was accepted.')
    expect(result.error.code).toBe('EQUIPMENT_NAME_TAKEN')
  })

  it('does not mistake an unrelated wrapped error for a duplicate', async () => {
    writeThrows = Object.assign(new Error('Failed query'), {
      cause: Object.assign(new Error('connection reset'), { code: '08006' }),
    })
    await expect(createEquipment(CREATE_INPUT)).rejects.toThrow()
  })

  it('rethrows an unexpected database error rather than swallowing it', async () => {
    // ADR-0003's split: an expected failure is a Result, an unexpected one throws and reaches an
    // error boundary. Catching a connection error here would hide a bug.
    writeThrows = Object.assign(new Error('connection reset'), { code: '08006' })
    await expect(createEquipment(CREATE_INPUT)).rejects.toThrow(/connection reset/)
  })

  it('reports a missing machine on update without disclosing whether it ever existed', async () => {
    returningQueue.push([]) // the WHERE matched nothing
    const result = await updateEquipment({ ...CREATE_INPUT, id: NEW_ID })
    if (result.ok) throw new Error('A missing machine was updated.')
    expect(result.error.code).toBe('EQUIPMENT_NOT_FOUND')
    // Identical whether the machine is absent or soft-deleted: a distinguishable message lets a
    // caller enumerate equipment ids.
    expect(result.error.message).toMatch(/could not be found/i)
  })
})

// ---------------------------------------------------------------------------
// 8. The form's entry point — the progressive-enhancement path
// ---------------------------------------------------------------------------

describe('submitEquipmentForm', () => {
  function formData(entries: Record<string, string>): FormData {
    const data = new FormData()
    for (const [key, value] of Object.entries(entries)) data.append(key, value)
    return data
  }

  it('creates from raw FormData when no id is present', async () => {
    signIn(officeSession())
    returningQueue.push([{ id: NEW_ID, name: 'Used 52 stander', status: 'active' }])

    // A SUCCESS REDIRECTS, which is why the state only ever carries a failure. `redirect` signals
    // by throwing, and it deliberately sits outside the actions' try/catch so a successful save is
    // never re-rendered as a form.
    await expect(
      submitEquipmentForm(
        {},
        formData({
          name: 'Used 52 stander',
          category: 'mower_stander',
          status: 'active',
          deckWidthInches: '52',
          parentEquipmentId: '',
          divisionId: '',
        }),
      ),
    ).rejects.toThrow('NEXT_REDIRECT:/equipment')

    expect(recorded.some((entry) => entry.kind === 'insert')).toBe(true)
  })

  it('updates when a hidden id rides along', async () => {
    signIn(officeSession())
    returningQueue.push([{ id: NEW_ID, name: 'Leaf loader', status: 'sold' }])

    await expect(
      submitEquipmentForm(
        {},
        formData({ id: NEW_ID, name: 'Leaf loader', category: 'leaf_loader', status: 'sold' }),
      ),
    ).rejects.toThrow('NEXT_REDIRECT:/equipment')

    expect(recorded.some((entry) => entry.kind === 'update')).toBe(true)
    expect(recorded.some((entry) => entry.kind === 'insert')).toBe(false)
  })

  it('returns the failure as state instead of redirecting', async () => {
    signIn(officeSession())
    const state = await submitEquipmentForm({}, formData({ name: '', category: 'mower_push' }))
    // No throw: the form re-renders with each message inline against its input.
    expect(state.result?.ok).toBe(false)
    if (state.result?.ok === false) {
      expect(state.result.error.fields?.name).toBeTruthy()
    }
  })

  it('denies a crew caller posting the form directly', async () => {
    signIn(crewSession())
    const state = await submitEquipmentForm({}, formData({ name: 'X', category: 'trimmer' }))
    if (state.result?.ok !== false) throw new Error('A crew caller submitted the form.')
    expect(state.result.error.code).toBe('FORBIDDEN')
  })
})
