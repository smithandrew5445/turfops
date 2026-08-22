// Server Action tests for the assignment history (TURF-033).
//
// The ticket names four required tests: the OPEN-ROW INVARIANT, a BACKDATED assignment,
// RELEASE-THEN-REASSIGN PRODUCING EXACTLY TWO ROWS, and an e2e. The first three are here; the e2e is
// e2e/crew-assignments.spec.ts. The authorization tests are additional and non-negotiable — a Server
// Action is a public URL (ADR-0002).
//
// WHY THE DATABASE AND next/cache ARE MOCKED — same reasoning as equipment.test.ts. There is no
// Postgres in this environment and the session provider is denyAllSessionProvider, so nothing reaches
// a real query. The mock is a recording double over Drizzle's builder chain, enough to observe WHICH
// statements an action issues, with what values, and in what order — which is exactly what "two rows,
// one closing and one opening" is an assertion about.
//
// THE GUARD TESTS ARE THE POINT of the first block. Each fails if `requirePermission` is removed from
// its action, because the denyAll provider means an unguarded action would proceed to the database and
// return something other than a FORBIDDEN/UNAUTHENTICATED Result.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Session } from '@/lib/auth'
import type { Result } from '@/lib/result'

type Recorded = { kind: string; values?: unknown }

const recorded: Recorded[] = []

/** Rows the next select should yield, queued in call order. */
let selectQueue: unknown[][] = []
/** Rows the next insert/update `.returning()` should yield, queued in call order. */
let returningQueue: unknown[][] = []
/** Thrown by the next write, to simulate a unique-constraint violation. */
let writeThrows: unknown = null

function nextSelect(): unknown[] {
  return selectQueue.shift() ?? []
}

function nextReturning(): unknown[] {
  return returningQueue.shift() ?? [{ id: NEW_SPAN_ID }]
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

function makeClient() {
  const client: Record<string, unknown> = {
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
  // The transaction hands back the SAME recording client, so a statement issued on `tx` lands in the
  // same ordered log — which is how "closed then opened, in that order" is asserted below.
  client.transaction = async (fn: (tx: unknown) => Promise<unknown>) => fn(client)
  return client
}

vi.mock('@/db/client', () => ({ db: makeClient() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const { resetSessionProvider, setSessionProvider } = await import('@/auth/session-provider')
const { assignEquipment, releaseEquipment, reassignEquipment, submitMoveEquipmentForm } =
  await import('./crew-assignments')

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const MACHINE_ID = '11111111-1111-4111-8111-111111111111'
const CREW_A_ID = '22222222-2222-4222-8222-222222222222'
const CREW_B_ID = '33333333-3333-4333-8333-333333333333'
const SPAN_ID = '44444444-4444-4444-8444-444444444444'
const NEW_SPAN_ID = '55555555-5555-4555-8555-555555555555'
const USER_ID = '66666666-6666-4666-8666-666666666666'

/** The business-local date every test pins, so nothing depends on the clock. */
const TODAY = '2026-08-21'

function officeSession(): Session {
  return {
    userId: USER_ID,
    email: 'owner@example.com',
    name: 'Owner',
    role: 'office',
    assignedCrew: null,
    expiresAt: new Date(Date.now() + 86_400_000),
  }
}

function crewSession(): Session {
  return {
    userId: '77777777-7777-4777-8777-777777777777',
    email: 'crew@example.com',
    name: 'Crew A Lead',
    role: 'crew',
    assignedCrew: 'Crew A',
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

const machineRow = { id: MACHINE_ID, name: '52" Toro' }
const crewARow = { id: CREW_A_ID, name: 'Crew A', isActive: true }
const crewBRow = { id: CREW_B_ID, name: 'Crew B', isActive: true }

/** The open span the seeded 52" Toro has: Crew A since 2026-06-01. */
function openSpanRow(overrides: Record<string, unknown> = {}) {
  return {
    id: SPAN_ID,
    equipmentId: MACHINE_ID,
    crewId: CREW_A_ID,
    crew: 'Crew A',
    assignedOn: '2026-06-01',
    ...overrides,
  }
}

/** A row as `loadSpans` selects it. */
function spanRow(overrides: Record<string, unknown> = {}) {
  return {
    id: SPAN_ID,
    crew: 'Crew A',
    assignedOn: '2026-06-01',
    releasedOn: null,
    ...overrides,
  }
}

function inserts(): Recorded[] {
  return recorded.filter((entry) => entry.kind === 'insert')
}

function updates(): Recorded[] {
  return recorded.filter((entry) => entry.kind === 'update')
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
// 1. Authorization — office-only, gated like /properties and /equipment
// ---------------------------------------------------------------------------

const ACTIONS: [string, () => Promise<Result<unknown>>][] = [
  [
    'assignEquipment',
    () =>
      assignEquipment(
        { equipmentId: MACHINE_ID, crewId: CREW_A_ID, assignedOn: '2026-06-01', reason: null },
        TODAY,
      ),
  ],
  [
    'releaseEquipment',
    () =>
      releaseEquipment(
        { assignmentId: SPAN_ID, releasedOn: '2026-08-01', reason: 'Blade came off' },
        TODAY,
      ),
  ],
  [
    'reassignEquipment',
    () =>
      reassignEquipment(
        { assignmentId: SPAN_ID, crewId: CREW_B_ID, handoverOn: '2026-08-01', reason: 'Moved' },
        TODAY,
      ),
  ],
]

describe('every assignment action denies an unauthenticated caller', () => {
  // The default provider is denyAllSessionProvider, which is the honest production state today. A
  // Server Action is a public URL: this is the request an attacker actually sends.
  for (const [name, invoke] of ACTIONS) {
    it(`${name} refuses with no session and touches no table`, async () => {
      const result = await invoke()
      expect(result.ok).toBe(false)
      if (result.ok) throw new Error('unreachable')
      expect(result.error.code).toMatch(/UNAUTHENTICATED|FORBIDDEN/)
      // The guard is the FIRST statement, so nothing was read or written.
      expect(recorded).toHaveLength(0)
    })
  }
})

describe('every assignment action denies a crew caller', () => {
  // Crew holds neither `equipment:write` nor `equipment:read:list` — both are in
  // CREW_FORBIDDEN_PERMISSIONS, so granting either throws at module load. This is the consequence at
  // the write boundary, and it is the ticket's "office-only, crew cannot enter" criterion.
  for (const [name, invoke] of ACTIONS) {
    it(`${name} refuses a crew session`, async () => {
      signIn(crewSession())
      const result = await invoke()
      expect(result.ok).toBe(false)
      if (result.ok) throw new Error('unreachable')
      expect(result.error.code).toBe('FORBIDDEN')
      expect(recorded).toHaveLength(0)
    })
  }
})

// ---------------------------------------------------------------------------
// 2. The one-open-assignment invariant — named, not a constraint string
// ---------------------------------------------------------------------------

describe('a machine cannot be assigned while a crew still has it', () => {
  it('names the crew currently holding it, before the database rejects it', async () => {
    signIn(officeSession())
    selectQueue = [
      [machineRow],
      [crewBRow],
      // One open span, held by Crew A.
      [spanRow({ crew: 'Crew A', releasedOn: null })],
    ]

    const result = await assignEquipment(
      { equipmentId: MACHINE_ID, crewId: CREW_B_ID, assignedOn: '2026-08-01', reason: null },
      TODAY,
    )

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.code).toBe('ASSIGNMENT_ALREADY_OPEN')
    // THE READABLE ERROR NAMES THE CREW. This is the whole criterion: "duplicate key value violates
    // unique constraint" does not say who has the machine, which is the one fact the foreman needs.
    expect(result.error.message).toContain('Crew A')
    expect(result.error.message).not.toMatch(/constraint|duplicate key|23505/i)
    expect(result.error.fields?.crewId).toContain('Crew A')
    // And nothing was written, so the partial unique index was never reached.
    expect(inserts()).toHaveLength(0)
  })

  it('turns a raced 23505 into the same readable sentence rather than a 500', async () => {
    signIn(officeSession())
    selectQueue = [[machineRow], [crewARow], []]
    // Drizzle wraps the driver error, so postgres-js's `code` lives on `.cause` — the defect found
    // on the duplicate-name path. A top-level-only check would rethrow this as an unhandled 500.
    writeThrows = Object.assign(new Error('DrizzleQueryError'), {
      cause: Object.assign(new Error('duplicate key value violates unique constraint'), {
        code: '23505',
      }),
    })

    const result = await assignEquipment(
      { equipmentId: MACHINE_ID, crewId: CREW_A_ID, assignedOn: '2026-08-01', reason: null },
      TODAY,
    )

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.code).toBe('ASSIGNMENT_ALREADY_OPEN')
    expect(result.error.message).not.toMatch(/constraint|duplicate key/i)
  })
})

// ---------------------------------------------------------------------------
// 3. Backdating — the normal case, and the overlap it can create
// ---------------------------------------------------------------------------

describe('backdating an assignment is accepted', () => {
  it('records a hand-over from two days ago against the day it happened', async () => {
    signIn(officeSession())
    selectQueue = [[machineRow], [crewARow], []]

    // "The foreman records Monday's move on Wednesday." The date the operator sets is the date
    // stored — there is deliberately no not-in-the-past rule.
    const result = await assignEquipment(
      { equipmentId: MACHINE_ID, crewId: CREW_A_ID, assignedOn: '2026-08-19', reason: null },
      TODAY,
    )

    expect(result.ok).toBe(true)
    const values = inserts()[0]?.values as Record<string, unknown>
    expect(values.assignedOn).toBe('2026-08-19')
    // BOTH crew columns, from the server-resolved pair. Writing the label alone fails the composite
    // FK `crew_equipment_assignments_crew_fk` outright — the defect that broke every createVisit.
    expect(values.crewId).toBe(CREW_A_ID)
    expect(values.crew).toBe('Crew A')
    // The actor is recorded from the session, never from the payload.
    expect(values.assignedByUserId).toBe(USER_ID)
  })

  it('accepts a backdate months into the past — a season of paper history is legitimate', async () => {
    signIn(officeSession())
    selectQueue = [[machineRow], [crewARow], []]
    const result = await assignEquipment(
      { equipmentId: MACHINE_ID, crewId: CREW_A_ID, assignedOn: '2025-10-22', reason: null },
      TODAY,
    )
    expect(result.ok).toBe(true)
  })

  it('refuses a date more than two weeks out, which is a fat-fingered year', async () => {
    signIn(officeSession())
    selectQueue = [[machineRow], [crewARow], []]
    // 2027 for 2026. A span in the future matches no visit, so the machine silently vanishes from
    // the right-sizing analysis rather than erroring.
    const result = await assignEquipment(
      { equipmentId: MACHINE_ID, crewId: CREW_A_ID, assignedOn: '2027-08-21', reason: null },
      TODAY,
    )
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.code).toBe('ASSIGNED_ON_TOO_FAR_FUTURE')
    expect(result.error.fields?.assignedOn).toContain('year')
    expect(inserts()).toHaveLength(0)
  })

  it('allows next week, because scheduling Monday’s swap on Friday is real', async () => {
    signIn(officeSession())
    selectQueue = [[machineRow], [crewARow], []]
    const result = await assignEquipment(
      { equipmentId: MACHINE_ID, crewId: CREW_A_ID, assignedOn: '2026-08-27', reason: null },
      TODAY,
    )
    expect(result.ok).toBe(true)
  })
})

describe('a backdated span cannot overlap an existing one', () => {
  // THE REAL GAP. `crew_equipment_assignments_one_open_per_equipment` is a PARTIAL unique index over
  // open rows, so two overlapping CLOSED spans insert cleanly — verified against the live database,
  // where a backdated second span over an existing closed one took the count from 10 to 11 with no
  // error. Two overlapping spans double-attribute the machine, so the Slice 6 join matches one visit
  // to two machines and the hours-per-1000-sqft figure silently splits or doubles. This is the only
  // guard.
  it('refuses an assignment backdated on top of a closed span, naming the clash', async () => {
    signIn(officeSession())
    selectQueue = [
      [machineRow],
      [crewBRow],
      // The seeded 36" walk-behind history: Crew A, 2026-04-06 to 2026-05-31, closed.
      [spanRow({ crew: 'Crew A', assignedOn: '2026-04-06', releasedOn: '2026-05-31' })],
    ]

    const result = await assignEquipment(
      { equipmentId: MACHINE_ID, crewId: CREW_B_ID, assignedOn: '2026-04-15', reason: null },
      TODAY,
    )

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.code).toBe('ASSIGNMENT_OVERLAP')
    expect(result.error.message).toContain('Crew A')
    expect(result.error.message).toContain('2026-04-06')
    // The message says WHY it matters, because "overlap" alone reads as pedantry to a foreman.
    expect(result.error.message).toMatch(/count those days twice/i)
    // The inline error lands on the date, because the date is what has to change.
    expect(result.error.fields?.assignedOn).toBeDefined()
    expect(inserts()).toHaveLength(0)
  })

  it('accepts an assignment starting the day after a closed span ends', async () => {
    signIn(officeSession())
    selectQueue = [
      [machineRow],
      [crewBRow],
      [spanRow({ crew: 'Crew A', assignedOn: '2026-04-06', releasedOn: '2026-05-31' })],
    ]
    const result = await assignEquipment(
      { equipmentId: MACHINE_ID, crewId: CREW_B_ID, assignedOn: '2026-06-01', reason: null },
      TODAY,
    )
    expect(result.ok).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// 4. Release — the only way an assignment ends
// ---------------------------------------------------------------------------

describe('releasing a machine closes the open span', () => {
  it('sets releasedOn and the reason, and never touches the crew', async () => {
    signIn(officeSession())
    selectQueue = [[openSpanRow()], [spanRow()]]

    const result = await releaseEquipment(
      { assignmentId: SPAN_ID, releasedOn: '2026-08-15', reason: 'Blade came off for the summer.' },
      TODAY,
    )

    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('unreachable')
    expect(result.data.spansWritten).toBe(1)

    const values = updates()[0]?.values as Record<string, unknown>
    expect(values.releasedOn).toBe('2026-08-15')
    expect(values.reason).toBe('Blade came off for the summer.')
    // APPEND-ONLY: a release changes the END of a span and nothing else. If either crew column ever
    // appears in this update, an edit-in-place path has been introduced and the history is mutable.
    expect(values).not.toHaveProperty('crew')
    expect(values).not.toHaveProperty('crewId')
    expect(values).not.toHaveProperty('assignedOn')
    // And no new row was opened.
    expect(inserts()).toHaveLength(0)
  })

  it('requires a reason — this is the boundary the comparison is read against', async () => {
    signIn(officeSession())
    const result = await releaseEquipment(
      { assignmentId: SPAN_ID, releasedOn: '2026-08-15', reason: '' },
      TODAY,
    )
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.code).toBe('VALIDATION_FAILED')
    expect(result.error.fields?.reason).toMatch(/why it moved/i)
    // Refused at the boundary, so no statement ran at all.
    expect(recorded).toHaveLength(0)
  })

  it('refuses a release before the assignment, in words rather than a constraint name', async () => {
    signIn(officeSession())
    selectQueue = [[openSpanRow({ assignedOn: '2026-06-01' })]]

    const result = await releaseEquipment(
      { assignmentId: SPAN_ID, releasedOn: '2026-05-01', reason: 'Typo' },
      TODAY,
    )

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    // `crew_equipment_assignments_range_ordered` exists in the database; the ticket's criterion is
    // that THE FORM SAYS SO. A release before the hand-over produces a range matching no visit, so
    // the machine silently disappears from the analysis rather than erroring.
    expect(result.error.code).toBe('RELEASED_BEFORE_ASSIGNED')
    expect(result.error.message).toContain('2026-06-01')
    expect(result.error.message).not.toMatch(/constraint|check violation/i)
    expect(result.error.fields?.releasedOn).toBeDefined()
    expect(updates()).toHaveLength(0)
  })

  it('reports a span someone else already closed rather than re-closing it', async () => {
    signIn(officeSession())
    // `loadOpenSpan` filters on `released_on is null`, so a stale page finds nothing.
    selectQueue = [[]]
    const result = await releaseEquipment(
      { assignmentId: SPAN_ID, releasedOn: '2026-08-15', reason: 'Came off' },
      TODAY,
    )
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.code).toBe('ASSIGNMENT_NOT_FOUND')
    expect(updates()).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
// 5. Release-then-reassign — EXACTLY TWO ROWS
// ---------------------------------------------------------------------------

describe('moving a machine between crews writes exactly two spans', () => {
  it('closes the outgoing span the day before and opens the incoming one on the day', async () => {
    signIn(officeSession())
    selectQueue = [[openSpanRow({ assignedOn: '2026-04-06', crew: 'Crew A' })], [crewBRow], [spanRow({ assignedOn: '2026-04-06' })]]
    returningQueue = [[{ id: SPAN_ID }], [{ id: NEW_SPAN_ID }]]

    // The ticket's own story: the 52" stander moves from Crew A to Crew B on 5/31.
    const result = await reassignEquipment(
      {
        assignmentId: SPAN_ID,
        crewId: CREW_B_ID,
        handoverOn: '2026-06-01',
        reason: 'Crew B picked up the commercial lots.',
      },
      TODAY,
    )

    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('unreachable')
    // EXACTLY TWO ROWS — one closed, one opened.
    expect(result.data.spansWritten).toBe(2)
    expect(updates()).toHaveLength(1)
    expect(inserts()).toHaveLength(1)

    // THE OUTGOING SPAN CLOSES THE DAY BEFORE THE HAND-OVER, because the ranges are inclusive on
    // both ends: a machine handed over on the 1st worked the 1st for the NEW crew. Closing on the
    // hand-over day would double-attribute that one day — our own write creating the exact silent
    // double-count the overlap guard exists to prevent.
    const closed = updates()[0]?.values as Record<string, unknown>
    expect(closed.releasedOn).toBe('2026-05-31')
    expect(closed).not.toHaveProperty('crewId')

    const opened = inserts()[0]?.values as Record<string, unknown>
    expect(opened.assignedOn).toBe('2026-06-01')
    expect(opened.crewId).toBe(CREW_B_ID)
    expect(opened.crew).toBe('Crew B')
    expect(opened.equipmentId).toBe(MACHINE_ID)

    // AND IN THAT ORDER. Opening before closing would momentarily have two open rows, which the
    // partial unique index rejects — the reassignment would fail outright.
    const order = recorded.filter((e) => e.kind !== 'select').map((e) => e.kind)
    expect(order).toEqual(['update', 'insert'])
  })

  it('refuses a move to the crew that already has it, suggesting release instead', async () => {
    signIn(officeSession())
    selectQueue = [[openSpanRow()], [crewARow]]
    const result = await reassignEquipment(
      { assignmentId: SPAN_ID, crewId: CREW_A_ID, handoverOn: '2026-08-01', reason: 'Moved' },
      TODAY,
    )
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.code).toBe('ASSIGNMENT_SAME_CREW')
    expect(result.error.message).toContain('Crew A')
    expect(updates()).toHaveLength(0)
    expect(inserts()).toHaveLength(0)
  })

  it('refuses a hand-over dated before the span it would close', async () => {
    signIn(officeSession())
    selectQueue = [[openSpanRow({ assignedOn: '2026-06-01' })], [crewBRow]]
    const result = await reassignEquipment(
      { assignmentId: SPAN_ID, crewId: CREW_B_ID, handoverOn: '2026-05-01', reason: 'Moved' },
      TODAY,
    )
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.code).toBe('HANDOVER_BEFORE_ASSIGNED')
    expect(inserts()).toHaveLength(0)
  })

  it('refuses a backdated hand-over that would land on an older closed span', async () => {
    signIn(officeSession())
    selectQueue = [
      [openSpanRow({ assignedOn: '2026-06-01' })],
      [crewBRow],
      [
        spanRow({ id: SPAN_ID, assignedOn: '2026-06-01', releasedOn: null }),
        // An older closed span the new incoming one would sit on top of.
        spanRow({ id: 'older', crew: 'Crew B', assignedOn: '2026-04-06', releasedOn: '2026-05-31' }),
      ],
    ]

    const result = await reassignEquipment(
      { assignmentId: SPAN_ID, crewId: CREW_B_ID, handoverOn: '2026-05-15', reason: 'Moved' },
      TODAY,
    )

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    // Either guard is a correct refusal here — what must NOT happen is the write going through.
    expect(['ASSIGNMENT_OVERLAP', 'HANDOVER_BEFORE_ASSIGNED']).toContain(result.error.code)
    expect(inserts()).toHaveLength(0)
  })

  it('writes nothing when the span was closed by someone else mid-flight', async () => {
    signIn(officeSession())
    selectQueue = [[openSpanRow({ assignedOn: '2026-04-06' })], [crewBRow], [spanRow({ assignedOn: '2026-04-06' })]]
    // The close matches no row: another foreman released it a second ago.
    returningQueue = [[]]

    const result = await reassignEquipment(
      { assignmentId: SPAN_ID, crewId: CREW_B_ID, handoverOn: '2026-06-01', reason: 'Moved' },
      TODAY,
    )

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.code).toBe('ASSIGNMENT_NOT_FOUND')
    // NO SECOND OPEN ROW. This is what a naive retry would create, and the partial unique index
    // would then reject every later assignment on this machine.
    expect(inserts()).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
// 6. The move form routes to the right action
// ---------------------------------------------------------------------------

describe('the move form treats an empty crew as a release', () => {
  function formData(entries: Record<string, string>): FormData {
    const data = new FormData()
    for (const [key, value] of Object.entries(entries)) data.set(key, value)
    return data
  }

  it('releases when the destination is “Nobody — it came off”', async () => {
    signIn(officeSession())
    selectQueue = [[openSpanRow()], [spanRow()]]

    const state = await submitMoveEquipmentForm(
      {},
      formData({
        assignmentId: SPAN_ID,
        crewId: '',
        movedOn: '2026-08-15',
        reason: 'Blade came off.',
      }),
    )

    expect(state.result?.ok).toBe(true)
    // One row closed, none opened — a release, not a reassignment.
    expect(updates()).toHaveLength(1)
    expect(inserts()).toHaveLength(0)
  })

  it('reassigns when a crew is chosen', async () => {
    signIn(officeSession())
    selectQueue = [[openSpanRow({ assignedOn: '2026-04-06' })], [crewBRow], [spanRow({ assignedOn: '2026-04-06' })]]
    returningQueue = [[{ id: SPAN_ID }], [{ id: NEW_SPAN_ID }]]

    const state = await submitMoveEquipmentForm(
      {},
      formData({
        assignmentId: SPAN_ID,
        crewId: CREW_B_ID,
        movedOn: '2026-06-01',
        reason: 'Crew B picked up the commercial lots.',
      }),
    )

    expect(state.result?.ok).toBe(true)
    expect(updates()).toHaveLength(1)
    expect(inserts()).toHaveLength(1)
  })
})

// ---------------------------------------------------------------------------
// 7. Validation at the boundary, and the rules needing a second row
// ---------------------------------------------------------------------------

describe('validation happens at the boundary, not in the database', () => {
  it('rejects a non-uuid machine id before any query', async () => {
    signIn(officeSession())
    const result = await assignEquipment(
      { equipmentId: 'not-a-uuid', crewId: CREW_A_ID, assignedOn: '2026-06-01', reason: null },
      TODAY,
    )
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.code).toBe('VALIDATION_FAILED')
    expect(result.error.fields?.equipmentId).toBeDefined()
    expect(recorded).toHaveLength(0)
  })

  it('rejects a date that does not exist', async () => {
    signIn(officeSession())
    const result = await assignEquipment(
      { equipmentId: MACHINE_ID, crewId: CREW_A_ID, assignedOn: '2026-02-30', reason: null },
      TODAY,
    )
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    // `Date` does not reject an unreal date, it ROLLS OVER, so a typo would file the move in March.
    expect(result.error.fields?.assignedOn).toMatch(/does not exist/i)
  })

  it('rejects a date in the wrong format rather than guessing at it', async () => {
    signIn(officeSession())
    const result = await assignEquipment(
      { equipmentId: MACHINE_ID, crewId: CREW_A_ID, assignedOn: '06/01/2026', reason: null },
      TODAY,
    )
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.fields?.assignedOn).toMatch(/YYYY-MM-DD/)
  })

  it('reports a missing machine without revealing whether the id exists', async () => {
    signIn(officeSession())
    selectQueue = [[]]
    const result = await assignEquipment(
      { equipmentId: MACHINE_ID, crewId: CREW_A_ID, assignedOn: '2026-06-01', reason: null },
      TODAY,
    )
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.code).toBe('EQUIPMENT_NOT_FOUND')
    expect(inserts()).toHaveLength(0)
  })

  it('refuses a retired crew — history keeps its spans, but it gets no machine tomorrow', async () => {
    signIn(officeSession())
    selectQueue = [[machineRow], [{ ...crewARow, isActive: false }]]
    const result = await assignEquipment(
      { equipmentId: MACHINE_ID, crewId: CREW_A_ID, assignedOn: '2026-06-01', reason: null },
      TODAY,
    )
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.error.code).toBe('CREW_NOT_AVAILABLE')
    expect(result.error.fields?.crewId).toBeDefined()
    expect(inserts()).toHaveLength(0)
  })

  it('stores a blank assignment reason as null, not an empty string', async () => {
    signIn(officeSession())
    selectQueue = [[machineRow], [crewARow], []]
    const result = await assignEquipment(
      { equipmentId: MACHINE_ID, crewId: CREW_A_ID, assignedOn: '2026-06-01', reason: '   ' },
      TODAY,
    )
    expect(result.ok).toBe(true)
    // "Not recorded" is a different fact from a zero-length reason, and the column is nullable.
    expect((inserts()[0]?.values as Record<string, unknown>).reason).toBeNull()
  })

  it('assigns a CARRIER exactly as it assigns a mower — no category branch anywhere', async () => {
    signIn(officeSession())
    selectQueue = [[{ id: MACHINE_ID, name: 'Truck 1 (F-250)' }], [crewARow], []]
    // A truck and a trailer legitimately stay open across the season boundary while plows close, so
    // there is no season logic and no category special case in this file.
    const result = await assignEquipment(
      { equipmentId: MACHINE_ID, crewId: CREW_A_ID, assignedOn: '2026-04-06', reason: null },
      TODAY,
    )
    expect(result.ok).toBe(true)
    expect(inserts()).toHaveLength(1)
  })
})
