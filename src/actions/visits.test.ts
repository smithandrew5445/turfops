import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Session } from '@/lib/auth'
import type { Result } from '@/lib/result'

// Server Action tests. The two things worth proving here are the two that a code reviewer
// cannot prove by reading: that a guard actually denies, and that a retry actually collapses.
//
// WHY THE DATABASE AND next/cache ARE MOCKED
// There is no Postgres in this environment and the session provider is denyAllSessionProvider
// (src/auth/session-provider.ts), so nothing reaches a real query. The mock is a recording
// double over Drizzle's builder chain — enough to observe WHICH statements an action issues and
// in what order, which is exactly what the idempotency claim rests on. Behaviour that needs a
// real unique constraint is called out in the relevant test.
//
// THE GUARD TESTS ARE THE POINT. Each one fails if `requirePermission` is removed from its
// action, because the denyAll provider means an unguarded action would proceed to the database
// and return something other than a FORBIDDEN/UNAUTHENTICATED Result.

// ---------------------------------------------------------------------------
// Test doubles
// ---------------------------------------------------------------------------

type Recorded = { kind: string; table: string; values?: unknown }

const recorded: Recorded[] = []

/** Rows the next select should yield, queued in call order. */
let selectQueue: unknown[][] = []
/** Rows the next update/insert `.returning()` should yield. */
let returningQueue: unknown[][] = []
/** Thrown by the next insert, to simulate a unique-constraint violation. */
let insertThrows: unknown = null

function nextSelect(): unknown[] {
  return selectQueue.shift() ?? []
}

function nextReturning(): unknown[] {
  return returningQueue.shift() ?? [{ id: 'inserted-id', propertyId: 'p1' }]
}

// A thenable that satisfies Drizzle's fluent chain: every builder method returns `this`, and
// awaiting resolves to the queued rows.
function selectBuilder(): Record<string, unknown> {
  const builder: Record<string, unknown> = {}
  for (const method of ['from', 'innerJoin', 'where', 'orderBy', 'limit', 'groupBy']) {
    builder[method] = () => builder
  }
  builder.then = (resolve: (rows: unknown[]) => unknown) => Promise.resolve(nextSelect()).then(resolve)
  return builder
}

function makeDb() {
  const client = {
    select: () => {
      recorded.push({ kind: 'select', table: 'unknown' })
      return selectBuilder()
    },
    insert: (table: { _: { name?: string } }) => ({
      values: (values: unknown) => {
        const name = tableName(table)
        recorded.push({ kind: 'insert', table: name, values })
        if (insertThrows !== null) {
          const toThrow = insertThrows
          insertThrows = null
          return {
            then: (_r: unknown, reject: (e: unknown) => unknown) => Promise.reject(toThrow).catch(reject),
            returning: () => Promise.reject(toThrow),
          }
        }
        const inserted: Record<string, unknown> = {
          then: (resolve: (v: unknown) => unknown) => Promise.resolve(undefined).then(resolve),
          returning: () => Promise.resolve(nextReturning()),
        }
        // TURF-045 upserts an assist rather than refusing a duplicate, so the chain has to continue
        // past `values`. Recorded as its own kind: "did the action UPSERT or plain-insert" is exactly
        // the claim the idempotency test rests on, and a mock that flattened them would hide it.
        inserted.onConflictDoUpdate = (config: unknown) => {
          recorded.push({ kind: 'onConflictDoUpdate', table: name, values: config })
          return { then: (resolve: (v: unknown) => unknown) => Promise.resolve(undefined).then(resolve) }
        }
        return inserted
      },
    }),
    delete: (table: { _: { name?: string } }) => ({
      where: (condition: unknown) => {
        recorded.push({ kind: 'delete', table: tableName(table), values: condition })
        return { then: (resolve: (v: unknown) => unknown) => Promise.resolve(undefined).then(resolve) }
      },
    }),
    update: (table: { _: { name?: string } }) => ({
      set: (values: unknown) => {
        recorded.push({ kind: 'update', table: tableName(table), values })
        return {
          where: () => ({
            returning: () => Promise.resolve(nextReturning()),
          }),
        }
      },
    }),
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(client),
  }
  return client
}

function tableName(table: unknown): string {
  if (typeof table === 'object' && table !== null) {
    const symbols = Object.getOwnPropertySymbols(table)
    for (const symbol of symbols) {
      if (String(symbol).includes('Name')) {
        const value = (table as Record<symbol, unknown>)[symbol]
        if (typeof value === 'string') return value
      }
    }
  }
  return 'unknown'
}

vi.mock('@/db/client', () => ({ db: makeDb() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

// Imported after the mocks are registered.
const { requirePermission } = await import('@/auth/guard')
const { resetSessionProvider, setSessionProvider } = await import('@/auth/session-provider')
const {
  cancelVisit,
  completeVisit,
  createVisit,
  recordVisitAssist,
  removeVisitAssist,
  rescheduleVisit,
  skipVisit,
  startVisit,
  submitCreateVisitForm,
  submitRecordVisitAssistForm,
  submitRescheduleVisitForm,
} = await import('./visits')
const { MAX_VISITS } = await import('./visits.schema')

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const VISIT_ID = '11111111-1111-4111-8111-111111111111'
const PROPERTY_ID = '22222222-2222-4222-8222-222222222222'
const DIVISION_ID = '33333333-3333-4333-8333-333333333333'
const CREW_ID = '44444444-4444-4444-8444-444444444444'

/**
 * The fixture's business date — AND THE CLOCK IS PINNED TO IT (see the `beforeEach` below).
 *
 * This was a bare literal with a real clock behind it, which passed on the day it was written and
 * then failed at midnight: `authorizeVisitRow` scopes a crew write to
 * `visit.scheduledDate === scope.localDate`, and the scope's date is resolved on the SERVER from
 * `Date.now()`. So the moment the real date advanced past this constant, ten tests began reporting
 * VISIT_NOT_FOUND and FORBIDDEN for visits that were simply no longer "today" — failures that
 * looked like broken authorization and were actually a stale fixture.
 *
 * Verified as pre-existing rather than introduced: the same ten fail on a clean tree.
 *
 * A test that asserts on "today" must own the clock. Chasing the literal forward would only move
 * the next failure, and pinning to a Friday specifically keeps this consistent with the seed's
 * mowing cadence (src/db/seed/data.ts).
 */
const TODAY = '2026-08-21'
const NOON_LOCAL_ON_TODAY = new Date(`${TODAY}T17:00:00Z`)

function officeSession(): Session {
  return {
    userId: '44444444-4444-4444-8444-444444444444',
    email: 'owner@example.com',
    name: 'Owner',
    role: 'office',
    assignedCrew: null,
    expiresAt: new Date(Date.now() + 86_400_000),
  }
}

function crewSession(assignedCrew = 'Crew 2'): Session {
  return {
    userId: '55555555-5555-4555-8555-555555555555',
    email: 'crew2@example.com',
    name: 'Crew 2 Lead',
    role: 'crew',
    assignedCrew,
    expiresAt: new Date(Date.now() + 86_400_000),
  }
}

function signIn(session: Session): void {
  setSessionProvider({ async getSession() { return session } })
}

/** A visit row as loadVisitState selects it. */
function visitRow(overrides: Record<string, unknown> = {}) {
  return {
    id: VISIT_ID,
    status: 'scheduled',
    propertyId: PROPERTY_ID,
    divisionId: DIVISION_ID,
    serviceType: 'mowing',
    scheduledDate: TODAY,
    // Both crew columns, as the row really carries them: `visits` binds `(crew_id, assigned_crew)`
    // to `crews (id, name)` by a composite FK, so a fixture with only the label would be a row
    // Postgres cannot store (src/db/schema/visits.ts).
    crewId: CREW_ID,
    assignedCrew: 'Crew 2',
    arrivalAt: null,
    ...overrides,
  }
}

/** A crew row as `resolveCrew` selects it. Active by default — the inactive case is its own test. */
/**
 * The total-visit count `createVisit` reads before doing anything else (TURF-051).
 *
 * QUEUED FIRST, because the ceiling check sits above the crew resolution — a schedule at its limit must
 * be refused before a crew lookup, not after. Zero rather than a realistic number because every test
 * here is about something else; the cap's own behaviour is asserted in its own describe block.
 */
const UNDER_VISIT_CAP: unknown[] = [{ total: 0 }]

function crewRow(overrides: Record<string, unknown> = {}) {
  return { id: CREW_ID, name: 'Crew 1', isActive: true, ...overrides }
}

const START_INPUT = {
  visitId: VISIT_ID,
  idempotencyKey: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
  arrivalAt: '2026-08-21T13:00:00Z',
}

const COMPLETE_INPUT = {
  visitId: VISIT_ID,
  idempotencyKey: 'b1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
  assignedCrew: 'Crew 2',
  arrivalAt: '2026-08-21T13:00:00Z',
  departureAt: '2026-08-21T14:30:00Z',
  laborHours: '1.50',
  // ONE PERSON, and the value has to be consistent rather than convenient: the window above is 90
  // minutes, so 1.50 labour hours is a single worker. crewSize: 2 here would be arithmetically
  // impossible and would fail `visits_labor_hours_reconcile` (TURF-020).
  crewSize: 1,
}

const SKIP_INPUT = {
  visitId: VISIT_ID,
  idempotencyKey: 'c1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
  reason: 'rain',
}

/** A second crew, so an assist fixture can name one that is NOT the crew on the visit. */
// Deliberately NOT 5555… — that uuid is already the crew session's userId, and a fixture that
// reused it would make an assist test that passed for the wrong reason unreadable.
const OTHER_CREW_ID = '66666666-6666-4666-8666-666666666666'

const ASSIST_INPUT = {
  visitId: VISIT_ID,
  crewId: OTHER_CREW_ID,
  laborHours: '1.25',
  assistingCrewSize: 1,
}

const CREATE_INPUT = {
  propertyId: PROPERTY_ID,
  divisionId: DIVISION_ID,
  serviceType: 'mowing',
  scheduledDate: '2026-08-28',
  // A crew ID, not a name. The action resolves the label from `crews` so the pair it stores cannot
  // disagree — see `resolveCrew` in visits.ts.
  crewId: CREW_ID,
}

beforeEach(() => {
  recorded.length = 0
  selectQueue = []
  returningQueue = []
  insertThrows = null
  resetSessionProvider()
  // PIN THE CLOCK. Crew authorization compares a visit's scheduled date against a date the server
  // resolves from Date.now(), so a suite asserting on "today" is otherwise a test that expires.
  // 17:00Z is midday in America/Chicago, which keeps the UTC day and the business day the same —
  // a 00:30Z instant would be the previous business day and would reintroduce the bug in reverse.
  vi.useFakeTimers()
  vi.setSystemTime(NOON_LOCAL_ON_TODAY)
})

afterEach(() => {
  vi.useRealTimers()
  resetSessionProvider()
})

// ---------------------------------------------------------------------------
// 1. Auth denial — every action, with no session at all
// ---------------------------------------------------------------------------

describe('every action denies an unauthenticated caller', () => {
  // The default provider is denyAllSessionProvider, which is the honest production state today.
  // A Server Action is a public URL: this is the request an attacker actually sends.
  // Typed as Result<unknown> so `if (result.ok) return` narrows and the error branch needs no
  // cast (docs/standards.md: no `as` to silence the compiler).
  const calls: Array<[string, () => Promise<Result<unknown>>]> = [
    ['startVisit', () => startVisit(START_INPUT)],
    ['completeVisit', () => completeVisit(COMPLETE_INPUT)],
    ['skipVisit', () => skipVisit(SKIP_INPUT)],
    ['cancelVisit', () => cancelVisit({ visitId: VISIT_ID, reason: 'duplicate' })],
    [
      'rescheduleVisit',
      () => rescheduleVisit({ visitId: VISIT_ID, scheduledDate: '2026-08-28', reason: 'rain' }),
    ],
    ['createVisit', () => createVisit(CREATE_INPUT)],
    ['recordVisitAssist', () => recordVisitAssist(ASSIST_INPUT)],
    ['removeVisitAssist', () => removeVisitAssist({ visitId: VISIT_ID, crewId: OTHER_CREW_ID })],
  ]

  for (const [name, invoke] of calls) {
    it(`${name} returns UNAUTHENTICATED and touches no table`, async () => {
      const result = await invoke()

      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.error.code).toBe('UNAUTHENTICATED')
      // Nothing was read or written. A guard that ran after the query would still have leaked
      // a row read and a timing signal.
      expect(recorded).toEqual([])
    })
  }

  it('denies with valid input, so the denial is the guard and not the validator', async () => {
    // If this passed only because the input was malformed, removing the guard would not fail the
    // test. The input here is fully valid.
    const result = await startVisit(START_INPUT)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('UNAUTHENTICATED')
  })
})

describe('the guard denies before the validator runs', () => {
  it('reports UNAUTHENTICATED rather than VALIDATION_FAILED for garbage input', async () => {
    // Order is load-bearing: validating first would tell an unauthenticated prober which fields
    // exist and what shape they take.
    const result = await startVisit({ nonsense: true })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('UNAUTHENTICATED')
    expect(result.error.code).not.toBe('VALIDATION_FAILED')
  })
})

// ---------------------------------------------------------------------------
// 2. Role-based denial — an authenticated caller lacking the permission
// ---------------------------------------------------------------------------

describe('crew cannot reach the office scheduling actions', () => {
  beforeEach(() => {
    signIn(crewSession())
  })

  const officeOnly: Array<[string, () => Promise<Result<unknown>>]> = [
    ['cancelVisit', () => cancelVisit({ visitId: VISIT_ID, reason: 'duplicate' })],
    [
      'rescheduleVisit',
      () => rescheduleVisit({ visitId: VISIT_ID, scheduledDate: '2026-08-28', reason: 'rain' }),
    ],
    ['createVisit', () => createVisit(CREATE_INPUT)],
    ['recordVisitAssist', () => recordVisitAssist(ASSIST_INPUT)],
    ['removeVisitAssist', () => removeVisitAssist({ visitId: VISIT_ID, crewId: OTHER_CREW_ID })],
  ]

  for (const [name, invoke] of officeOnly) {
    it(`${name} returns FORBIDDEN for a crew session`, async () => {
      const result = await invoke()

      expect(result.ok).toBe(false)
      if (result.ok) return
      // visit:write:schedule is on CREW_FORBIDDEN_PERMISSIONS — crew scheduling their own work
      // would let a crew member cancel a route they did not want to run.
      expect(result.error.code).toBe('FORBIDDEN')
      expect(recorded).toEqual([])
    })
  }

  it('the denial message names neither the role nor the permission', async () => {
    const result = await createVisit(CREATE_INPUT)
    expect(result.ok).toBe(false)
    if (result.ok) return
    // A message saying "office role required" tells an attacker which role to phish.
    expect(result.error.message).not.toMatch(/office|crew|permission|schedule/i)
  })
})

describe('crew money writes are gated by a second permission', () => {
  it('refuses a crew completion that carries revenue rather than dropping it', async () => {
    signIn(crewSession())
    selectQueue = [[], [visitRow()]]

    const result = await completeVisit({ ...COMPLETE_INPUT, revenueMicros: '62.50' })

    expect(result.ok).toBe(false)
    if (result.ok) return
    // Silently ignoring the field would leave a crew member believing revenue was saved — the
    // exact "looks sent and was not" failure ADR-0003 is written against.
    expect(result.error.code).toBe('FORBIDDEN')
  })

  it('allows a crew completion with no money on it', async () => {
    signIn(crewSession())
    // in_progress, because scheduled -> complete is not a legal transition: a visit must be
    // started before it can be completed.
    selectQueue = [[], [visitRow({ status: 'in_progress' })]]
    returningQueue = [[{ id: VISIT_ID }]]

    const result = await completeVisit(COMPLETE_INPUT)

    expect(result.ok).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// 3. Row-level scope — holding the permission is not owning the row
// ---------------------------------------------------------------------------

describe('a crew member may only touch their own visits, on their own day', () => {
  beforeEach(() => {
    signIn(crewSession('Crew 2'))
  })

  it("refuses another crew's visit", async () => {
    selectQueue = [[], [visitRow({ assignedCrew: 'Crew 1' })]]

    const result = await startVisit(START_INPUT)

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('VISIT_NOT_FOUND')
  })

  it("refuses their own visit on a different day", async () => {
    selectQueue = [[], [visitRow({ scheduledDate: '2026-08-14' })]]

    const result = await startVisit(START_INPUT)

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('VISIT_NOT_FOUND')
  })

  // THE MIDNIGHT PROBLEM (field-scout, TURF-013). A snow push tapped at 11:52pm and flushed at
  // 12:07am reaches a server whose businessLocalDate has already rolled over. Without a carried
  // work date the crew's OWN completion is rejected as VISIT_NOT_FOUND — and snow is overnight
  // work, so that is most of December through March, discarding a liability record.
  describe('a queued write that flushes across midnight', () => {
    const YESTERDAY = '2026-08-20' // TODAY is 2026-08-21

    it("accepts the crew's own visit from yesterday when the write carries that date", async () => {
      selectQueue = [[], [visitRow({ scheduledDate: YESTERDAY })]]

      const result = await startVisit({ ...START_INPUT, workDate: YESTERDAY })

      expect(result.ok).toBe(true)
    })

    it('still refuses the same visit when no work date is carried', async () => {
      // Proves the fix is the carried date doing the work, not a weakened check.
      selectQueue = [[], [visitRow({ scheduledDate: YESTERDAY })]]

      const result = await startVisit(START_INPUT)

      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.error.code).toBe('VISIT_NOT_FOUND')
    })

    it('refuses a claim older than one midnight, so a tablet cannot reopen last week', async () => {
      // The bound is what keeps this from being a hole: a queue flushing across ONE midnight is
      // the real case. "Close out the route from six days ago" is not.
      for (const stale of ['2026-08-19', '2026-08-15', '2026-07-21']) {
        selectQueue = [[], [visitRow({ scheduledDate: stale })]]
        const result = await startVisit({ ...START_INPUT, workDate: stale })
        expect(result.ok, stale).toBe(false)
      }
    })

    it('refuses a FUTURE claimed date', async () => {
      selectQueue = [[], [visitRow({ scheduledDate: '2026-08-22' })]]

      const result = await startVisit({ ...START_INPUT, workDate: '2026-08-22' })

      expect(result.ok).toBe(false)
    })

    it("never lets a carried date reach another crew's work", async () => {
      // The date check widens by one day; the CREW check does not widen at all.
      selectQueue = [[], [visitRow({ assignedCrew: 'Crew 1', scheduledDate: YESTERDAY })]]

      const result = await startVisit({ ...START_INPUT, workDate: YESTERDAY })

      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.error.code).toBe('VISIT_NOT_FOUND')
    })

    it('rejects a malformed or unreal carried date at the boundary', async () => {
      for (const bad of ['not-a-date', '2026-02-30', '08/20/2026', '2026-8-20']) {
        selectQueue = [[], [visitRow({ scheduledDate: YESTERDAY })]]
        const result = await startVisit({ ...START_INPUT, workDate: bad })
        expect(result.ok, bad).toBe(false)
      }
    })
  })

  it('uses an indistinguishable error, so visit ids cannot be enumerated', async () => {
    selectQueue = [[], []]
    const absent = await startVisit(START_INPUT)
    selectQueue = [[], [visitRow({ assignedCrew: 'Crew 1' })]]
    const forbidden = await startVisit(START_INPUT)

    expect(absent.ok).toBe(false)
    expect(forbidden.ok).toBe(false)
    if (absent.ok || forbidden.ok) return
    expect(absent.error).toEqual(forbidden.error)
  })
})

// ---------------------------------------------------------------------------
// 4. Validation failures reach the caller as field errors
// ---------------------------------------------------------------------------

describe('validation failures are reported per field', () => {
  beforeEach(() => {
    signIn(officeSession())
  })

  it('rejects a non-uuid visit id', async () => {
    const result = await startVisit({ ...START_INPUT, visitId: 'nope' })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('VALIDATION_FAILED')
    expect(result.error.fields?.visitId).toBeDefined()
    expect(recorded).toEqual([])
  })

  it('rejects a field mutation with no idempotency key', async () => {
    const result = await completeVisit({ ...COMPLETE_INPUT, idempotencyKey: undefined })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.fields?.idempotencyKey).toBeDefined()
  })

  it('rejects a skip with no reason', async () => {
    const result = await skipVisit({ ...SKIP_INPUT, reason: undefined })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.fields?.reason).toBeDefined()
  })

  it('rejects money that is not a parseable decimal string', async () => {
    const result = await createVisit({ ...CREATE_INPUT, revenueMicros: 'about sixty bucks' })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.fields?.revenueMicros).toBeDefined()
  })

  it('rejects a create missing its required crew', async () => {
    const result = await createVisit({ ...CREATE_INPUT, crewId: undefined })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.fields?.crewId).toBeDefined()
  })

  it('rejects a crew name where a crew id belongs', async () => {
    // The label is DERIVED server-side and never accepted from a caller, so 'Crew 1' is not a
    // crew here — it is an unparseable id. A schema that took the name would have to look the id up
    // from client text, and a stale or misspelled label would fail as "crew not found" on a value
    // the operator picked from a list.
    const result = await createVisit({ ...CREATE_INPUT, crewId: 'Crew 1' })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.fields?.crewId).toBeDefined()
  })

  it('never returns a stack trace or SQL in the message', async () => {
    const result = await startVisit({ visitId: 'nope', idempotencyKey: 'x', arrivalAt: 'nope' })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.message).not.toMatch(/select|insert|at Object|node_modules/i)
  })
})

// ---------------------------------------------------------------------------
// 5. The domain layer decides, not the action
// ---------------------------------------------------------------------------

describe('illegal transitions are refused by the domain rules', () => {
  beforeEach(() => {
    signIn(officeSession())
  })

  it('refuses to start a visit that is already complete', async () => {
    selectQueue = [[], [visitRow({ status: 'complete' })]]

    const result = await startVisit(START_INPUT)

    expect(result.ok).toBe(false)
    if (result.ok) return
    // Terminal means immutable — the office creates a new visit instead.
    expect(result.error.code).toBe('VISIT_TERMINAL_STATE')
    // Nothing was written.
    expect(recorded.filter((entry) => entry.kind !== 'select')).toEqual([])
  })

  it('refuses to complete a visit that was never started', async () => {
    selectQueue = [[], [visitRow({ status: 'scheduled' })]]

    const result = await completeVisit(COMPLETE_INPUT)

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('VISIT_ILLEGAL_TRANSITION')
  })

  it('demands an explicit billability answer for a context-dependent skip reason', async () => {
    selectQueue = [[], [visitRow()]]

    const result = await skipVisit({ ...SKIP_INPUT, reason: 'customer_request' })

    expect(result.ok).toBe(false)
    if (result.ok) return
    // Defaulting either way quietly bills or forgives real money.
    expect(result.error.code).toBe('VISIT_SKIP_BILLABILITY_REQUIRED')
  })

  it('refuses to bill a rain skip even when the caller asks for it', async () => {
    selectQueue = [[], [visitRow()]]

    const result = await skipVisit({ ...SKIP_INPUT, reason: 'rain', isBillable: true })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('VISIT_SKIP_NOT_BILLABLE')
  })

  it('forces isBillable false on a rain skip, taking the outcome not the input', async () => {
    selectQueue = [[], [visitRow()]]
    returningQueue = [[{ id: VISIT_ID }]]

    const result = await skipVisit({ ...SKIP_INPUT, reason: 'rain', isBillable: false })

    expect(result.ok).toBe(true)
    const update = recorded.find((entry) => entry.kind === 'update')
    expect((update?.values as { isBillable?: unknown }).isBillable).toBe(false)
    expect((update?.values as { skipReason?: unknown }).skipReason).toBe('rain')
  })
})

// ---------------------------------------------------------------------------
// 6. IDEMPOTENCY — the reason this file exists
// ---------------------------------------------------------------------------

describe('idempotency: five taps at a spinner create one record', () => {
  beforeEach(() => {
    signIn(crewSession())
  })

  it('completeVisit writes once and reports the replay as already applied', async () => {
    // First tap: no prior event, visit is in progress, the write goes through.
    selectQueue = [[], [visitRow({ status: 'in_progress' })]]
    returningQueue = [[{ id: VISIT_ID }]]

    const first = await completeVisit(COMPLETE_INPUT)

    expect(first.ok).toBe(true)
    if (!first.ok) return
    expect(first.data.wasAlreadyApplied).toBe(false)

    const writesAfterFirst = recorded.filter((entry) => entry.kind !== 'select')
    expect(writesAfterFirst).toHaveLength(2) // one event insert + one visit update

    // Second tap, same key. The event row now exists, which is what the pre-read finds.
    recorded.length = 0
    selectQueue = [[{ toStatus: 'complete' }]]

    const second = await completeVisit(COMPLETE_INPUT)

    expect(second.ok).toBe(true)
    if (!second.ok) return
    // Reported as success, not an error: a crew member shown "already completed — error" taps
    // again.
    expect(second.data.wasAlreadyApplied).toBe(true)
    expect(second.data.status).toBe('complete')
    // ONE record total. No second event, no second update.
    expect(recorded.filter((entry) => entry.kind !== 'select')).toEqual([])
  })

  it('five taps produce one event insert', async () => {
    selectQueue = [[], [visitRow({ status: 'in_progress' })]]
    returningQueue = [[{ id: VISIT_ID }]]
    await completeVisit(COMPLETE_INPUT)

    const insertsAfterFirstTap = recorded.filter((entry) => entry.kind === 'insert').length
    recorded.length = 0

    for (let tap = 0; tap < 4; tap += 1) {
      selectQueue = [[{ toStatus: 'complete' }]]
      const replay = await completeVisit(COMPLETE_INPUT)
      expect(replay.ok).toBe(true)
    }

    expect(insertsAfterFirstTap).toBe(1)
    expect(recorded.filter((entry) => entry.kind === 'insert')).toEqual([])
  })

  it('the audit event is inserted BEFORE the visit update', async () => {
    // Order is the mechanism, not a style choice: the unique constraint on
    // (visit_id, idempotency_key) can only roll back the update if the event insert comes first.
    selectQueue = [[], [visitRow({ status: 'in_progress' })]]
    returningQueue = [[{ id: VISIT_ID }]]

    await completeVisit(COMPLETE_INPUT)

    const writes = recorded.filter((entry) => entry.kind !== 'select').map((entry) => entry.kind)
    expect(writes).toEqual(['insert', 'update'])
  })

  it('a concurrent duplicate insert (unique violation) collapses to one record', async () => {
    // The race the pre-read cannot catch: two taps both read "no event", both proceed, and the
    // database rejects the second. Simulated by throwing SQLSTATE 23505 from the insert, which is
    // what postgres actually raises.
    selectQueue = [[], [visitRow({ status: 'in_progress' })], [visitRow({ status: 'complete' })]]
    insertThrows = Object.assign(new Error('duplicate key value'), { code: '23505' })

    const result = await completeVisit(COMPLETE_INPUT)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.wasAlreadyApplied).toBe(true)
    // The visit update never ran, because the transaction rolled back.
    expect(recorded.filter((entry) => entry.kind === 'update')).toEqual([])
  })

  it('startVisit is idempotent on the same key', async () => {
    selectQueue = [[{ toStatus: 'in_progress' }]]

    const result = await startVisit(START_INPUT)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.wasAlreadyApplied).toBe(true)
    expect(recorded.filter((entry) => entry.kind !== 'select')).toEqual([])
  })

  it('skipVisit is idempotent on the same key', async () => {
    selectQueue = [[{ toStatus: 'skipped' }]]

    const result = await skipVisit(SKIP_INPUT)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.wasAlreadyApplied).toBe(true)
    expect(recorded.filter((entry) => entry.kind !== 'select')).toEqual([])
  })

  it('a DIFFERENT key on the same visit is a new intent, not a replay', async () => {
    // Two genuinely separate actions must both apply. Keying on the visit alone would wrongly
    // collapse "started" and "completed" into one.
    selectQueue = [[], [visitRow({ status: 'in_progress' })]]
    returningQueue = [[{ id: VISIT_ID }]]

    const result = await completeVisit({
      ...COMPLETE_INPUT,
      idempotencyKey: 'f1f2f3f4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.wasAlreadyApplied).toBe(false)
  })

  it('carries the idempotency key onto the event row', async () => {
    selectQueue = [[], [visitRow({ status: 'in_progress' })]]
    returningQueue = [[{ id: VISIT_ID }]]

    await completeVisit(COMPLETE_INPUT)

    const insert = recorded.find((entry) => entry.kind === 'insert')
    expect((insert?.values as { idempotencyKey?: unknown }).idempotencyKey).toBe(
      COMPLETE_INPUT.idempotencyKey,
    )
  })
})

describe('office actions record a null idempotency key', () => {
  beforeEach(() => {
    signIn(officeSession())
  })

  it('cancelVisit stores no key, so two deliberate cancels are two transitions', async () => {
    selectQueue = [[visitRow()]]
    returningQueue = [[{ id: VISIT_ID }]]

    const result = await cancelVisit({ visitId: VISIT_ID, reason: 'scheduling_error' })

    expect(result.ok).toBe(true)
    const insert = recorded.find((entry) => entry.kind === 'insert')
    expect((insert?.values as { idempotencyKey?: unknown }).idempotencyKey).toBeNull()
  })

  it('cancelVisit takes the actor from the session, never from the input', async () => {
    selectQueue = [[visitRow()]]
    returningQueue = [[{ id: VISIT_ID }]]

    await cancelVisit({
      visitId: VISIT_ID,
      reason: 'duplicate',
      canceledByUserId: '99999999-9999-4999-8999-999999999999',
    })

    const update = recorded.find((entry) => entry.kind === 'update')
    expect((update?.values as { canceledByUserId?: unknown }).canceledByUserId).toBe(
      officeSession().userId,
    )
  })
})

// ---------------------------------------------------------------------------
// 7. Reschedule preserves the delay chain
// ---------------------------------------------------------------------------

describe('rescheduleVisit', () => {
  beforeEach(() => {
    signIn(officeSession())
  })

  it('creates a replacement and points the original at it, rather than editing the date', async () => {
    selectQueue = [[visitRow()]]
    returningQueue = [[{ id: 'replacement-id' }], [{ id: VISIT_ID }]]

    const result = await rescheduleVisit({
      visitId: VISIT_ID,
      scheduledDate: '2026-08-28',
      reason: 'rain',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.replacementVisitId).toBe('replacement-id')

    const update = recorded.find((entry) => entry.kind === 'update')
    // The original becomes skipped and points forward. Overwriting its date instead would erase
    // the fact that rain caused a delay, and "how many mows did rain cost us" becomes
    // unanswerable.
    expect((update?.values as { status?: unknown }).status).toBe('skipped')
    expect((update?.values as { rescheduledToVisitId?: unknown }).rescheduledToVisitId).toBe(
      'replacement-id',
    )
  })

  it('refuses a reschedule onto the same date', async () => {
    selectQueue = [[visitRow()]]

    const result = await rescheduleVisit({
      visitId: VISIT_ID,
      scheduledDate: TODAY,
      reason: 'rain',
    })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('VISIT_RESCHEDULE_SAME_DATE')
  })

  it('the replacement inherits the crew PAIR unless reassigned', async () => {
    selectQueue = [[visitRow({ crewId: CREW_ID, assignedCrew: 'Crew 2' })]]
    returningQueue = [[{ id: 'replacement-id' }], [{ id: VISIT_ID }]]

    await rescheduleVisit({ visitId: VISIT_ID, scheduledDate: '2026-08-28', reason: 'rain' })

    const insert = recorded.find(
      (entry) => entry.kind === 'insert' && (entry.values as { scheduledDate?: unknown }).scheduledDate,
    )
    // BOTH columns, copied together. Copying the label alone leaves `crew_id` null, which the
    // `visits_crew_id_and_label_together` check rejects — the same defect the create path had.
    expect((insert?.values as { crewId?: unknown }).crewId).toBe(CREW_ID)
    expect((insert?.values as { assignedCrew?: unknown }).assignedCrew).toBe('Crew 2')
  })

  it('reassigns the replacement to another crew, resolving the label server-side', async () => {
    const OTHER_CREW = '55555555-5555-4555-8555-555555555555'
    // Two selects: the visit, then the crew being reassigned to.
    selectQueue = [
      [visitRow({ crewId: CREW_ID, assignedCrew: 'Crew A' })],
      [crewRow({ id: OTHER_CREW, name: 'Crew B' })],
    ]
    returningQueue = [[{ id: 'replacement-id' }], [{ id: VISIT_ID }]]

    // A rained-out Tuesday route often comes back on a day another crew is closer to.
    await rescheduleVisit({
      visitId: VISIT_ID,
      scheduledDate: '2026-08-28',
      reason: 'rain',
      crewId: OTHER_CREW,
    })

    const insert = recorded.find(
      (entry) => entry.kind === 'insert' && (entry.values as { scheduledDate?: unknown }).scheduledDate,
    )
    expect((insert?.values as { crewId?: unknown }).crewId).toBe(OTHER_CREW)
    expect((insert?.values as { assignedCrew?: unknown }).assignedCrew).toBe('Crew B')
  })

  it('leaves an unassigned visit unassigned rather than inventing a crew', async () => {
    // A visit can exist before dispatch decides who takes it; both columns null is a legal row.
    selectQueue = [[visitRow({ crewId: null, assignedCrew: null })]]
    returningQueue = [[{ id: 'replacement-id' }], [{ id: VISIT_ID }]]

    await rescheduleVisit({ visitId: VISIT_ID, scheduledDate: '2026-08-28', reason: 'rain' })

    const insert = recorded.find(
      (entry) => entry.kind === 'insert' && (entry.values as { scheduledDate?: unknown }).scheduledDate,
    )
    expect((insert?.values as { crewId?: unknown }).crewId).toBeNull()
    expect((insert?.values as { assignedCrew?: unknown }).assignedCrew).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// 8. createVisit
// ---------------------------------------------------------------------------

describe('createVisit', () => {
  beforeEach(() => {
    signIn(officeSession())
  })

  it('refuses to create a visit once the schedule is at its ceiling', async () => {
    // THE MULTIPLIER, CAPPED (TURF-051). `MAX_PHOTOS_PER_VISIT` bounds one visit at 20 photos; without
    // a bound on VISITS the storage a caller can create is 20 × unlimited. The public demo prints its
    // credentials on an indexed page, so that is a script rather than a hypothesis.
    //
    // The count is queued at the ceiling and NO crew row follows it — if the refusal did not happen
    // first, the crew resolution would read an empty queue and this test would fail for the wrong
    // reason. That absence is deliberate: it proves the check runs before any other work.
    selectQueue = [[{ total: MAX_VISITS }]]

    const result = await createVisit(CREATE_INPUT)

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('VISIT_LIMIT_REACHED')
    // Nothing written, which is the whole point of a cost control.
    expect(recorded.filter((r) => r.kind === 'insert')).toEqual([])
  })

  it('allows the visit that fills the last slot', async () => {
    // THE OFF-BY-ONE IN THE DIRECTION THAT COSTS THE OWNER. A cap refusing one visit early would block
    // a real job from being scheduled, and that reads as a broken app rather than as a limit.
    selectQueue = [[{ total: MAX_VISITS - 1 }], [crewRow()]]

    const result = await createVisit(CREATE_INPUT)

    expect(result.ok).toBe(true)
  })

  it('creates a scheduled visit and logs its creation event', async () => {
    selectQueue = [UNDER_VISIT_CAP, [crewRow()]]
    returningQueue = [[{ id: 'new-visit', propertyId: PROPERTY_ID }]]

    const result = await createVisit(CREATE_INPUT)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.status).toBe('scheduled')

    const events = recorded.filter(
      (entry) => entry.kind === 'insert' && (entry.values as { toStatus?: unknown }).toStatus,
    )
    // from_status null: there is no prior state to move out of.
    expect((events[0]?.values as { fromStatus?: unknown }).fromStatus).toBeNull()
    expect((events[0]?.values as { toStatus?: unknown }).toStatus).toBe('scheduled')
  })

  it('never takes status from the caller', async () => {
    selectQueue = [UNDER_VISIT_CAP, [crewRow()]]
    returningQueue = [[{ id: 'new-visit', propertyId: PROPERTY_ID }]]

    await createVisit({ ...CREATE_INPUT, status: 'complete' })

    const insert = recorded.find(
      (entry) => entry.kind === 'insert' && (entry.values as { propertyId?: unknown }).propertyId,
    )
    // Mass assignment would let anyone create a pre-completed, billable visit.
    expect((insert?.values as { status?: unknown }).status).toBe('scheduled')
  })

  // THE DEFECT TURF-008 FOUND. Migration 0003 added `crew_id` beside the denormalised label and
  // bound the pair with a composite FK plus the check `visits_crew_id_and_label_together`. This
  // action still wrote the LABEL ALONE, which that check rejects outright — so every real create
  // failed while the mocked unit tests passed, because a fake db has no constraints. Verified
  // against the demo database: inserting `assigned_crew` with a null `crew_id` raises
  // "violates check constraint visits_crew_id_and_label_together" by name.
  it('writes BOTH crew columns, from the crew row rather than from the caller', async () => {
    selectQueue = [UNDER_VISIT_CAP, [crewRow({ name: 'Crew A' })]]
    returningQueue = [[{ id: 'new-visit', propertyId: PROPERTY_ID }]]

    await createVisit(CREATE_INPUT)

    const insert = recorded.find(
      (entry) => entry.kind === 'insert' && (entry.values as { propertyId?: unknown }).propertyId,
    )
    expect((insert?.values as { crewId?: unknown }).crewId).toBe(CREW_ID)
    // The label comes from the crews row, so it cannot name a crew other than `crew_id` points at.
    expect((insert?.values as { assignedCrew?: unknown }).assignedCrew).toBe('Crew A')
  })

  it('refuses to book new work onto a retired crew', async () => {
    // A retired crew keeps every visit it ever ran — that is job-costing history — but it will not
    // be there on Tuesday, so it cannot take new work. The FK alone would accept it.
    selectQueue = [UNDER_VISIT_CAP, [crewRow({ isActive: false })]]

    const result = await createVisit(CREATE_INPUT)

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('CREW_NOT_ASSIGNABLE')
    expect(result.error.fields?.crewId).toBeDefined()
    // Nothing was written.
    expect(recorded.some((entry) => entry.kind === 'insert')).toBe(false)
  })

  it('refuses a crew id that does not exist, without writing anything', async () => {
    selectQueue = [[]]

    const result = await createVisit(CREATE_INPUT)

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('CREW_NOT_ASSIGNABLE')
    expect(recorded.some((entry) => entry.kind === 'insert')).toBe(false)
  })

  it('turns a foreign-key violation into a reload-and-retry message', async () => {
    selectQueue = [UNDER_VISIT_CAP, [crewRow()]]
    insertThrows = Object.assign(new Error('violates foreign key constraint'), { code: '23503' })

    const result = await createVisit(CREATE_INPUT)

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('VISIT_INVALID_REFERENCE')
    // The constraint name and the SQL never reach the client.
    expect(result.error.message).not.toMatch(/constraint|foreign key|visits_/i)
  })
})

// ---------------------------------------------------------------------------
// 9. Unexpected failures throw rather than becoming a friendly Result
// ---------------------------------------------------------------------------

describe('unexpected failures are not swallowed', () => {
  it('lets a non-constraint database error throw to the error boundary', async () => {
    signIn(officeSession())
    selectQueue = [[visitRow()]]
    // A dead connection is a bug or an outage, not an expected outcome. Wrapping it in a
    // Result would hide it behind "something went wrong" (ADR-0003 §2).
    insertThrows = Object.assign(new Error('connection terminated unexpectedly'), {
      code: '08006',
    })

    await expect(cancelVisit({ visitId: VISIT_ID, reason: 'duplicate' })).rejects.toThrow(
      /connection terminated/,
    )
  })
})

// ---------------------------------------------------------------------------
// 10. The guards themselves
// ---------------------------------------------------------------------------

describe('requirePermission (the guard these actions depend on)', () => {
  it('denies when no session provider is wired — the production default today', async () => {
    const result = await requirePermission('visit:write:field_progress')

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('UNAUTHENTICATED')
  })

  it('grants a crew session its field-progress capability', async () => {
    signIn(crewSession())

    const result = await requirePermission('visit:write:field_progress')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    // The scope arrives with the permission, so a caller cannot forget to filter.
    expect(result.data.scope.kind).toBe('assigned_today')
  })

  it('denies a crew session the scheduling capability', async () => {
    signIn(crewSession())

    const result = await requirePermission('visit:write:schedule')

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('FORBIDDEN')
  })

  it('denies an expired session', async () => {
    signIn({ ...officeSession(), expiresAt: new Date(Date.now() - 1_000) })

    const result = await requirePermission('visit:write:schedule')

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('UNAUTHENTICATED')
  })
})

// ---------------------------------------------------------------------------
// 10. The form adapters echo a rejected submission back
// ---------------------------------------------------------------------------

function formDataFrom(entries: Record<string, string>): FormData {
  const data = new FormData()
  for (const [key, value] of Object.entries(entries)) data.append(key, value)
  return data
}

describe('form adapters preserve what the operator typed', () => {
  beforeEach(() => {
    signIn(officeSession())
  })

  // THE DEFECT THIS LOCKS DOWN, found by the e2e and not by reading: `useActionState` re-renders the
  // form from the returned state, so uncontrolled inputs whose `defaultValue` is '' come back EMPTY.
  // A reschedule rejected for a missing billability answer — the GUARANTEED outcome for
  // `customer_request` and `gate_locked_no_access`, because the domain layer refuses to default it —
  // threw away the date and reason the operator had just chosen and asked them to redo it.
  it('returns the submitted values when a reschedule is rejected for missing billability', async () => {
    selectQueue = [[visitRow()]]

    const state = await submitRescheduleVisitForm(
      {},
      formDataFrom({
        visitId: VISIT_ID,
        scheduledDate: '2026-08-28',
        reason: 'gate_locked_no_access',
        note: 'customer left the gate locked',
        // isBillable deliberately absent: an unanswered radio group is simply not in FormData.
      }),
    )

    expect(state.result?.ok).toBe(false)
    expect(state.values?.scheduledDate).toBe('2026-08-28')
    expect(state.values?.reason).toBe('gate_locked_no_access')
    expect(state.values?.note).toBe('customer left the gate locked')
  })

  it('returns the submitted values when a create is rejected', async () => {
    const state = await submitCreateVisitForm(
      {},
      formDataFrom({
        propertyId: PROPERTY_ID,
        divisionId: DIVISION_ID,
        serviceType: 'mowing',
        scheduledDate: '2026-09-15',
        crewId: CREW_ID,
        crewNote: 'fallen branch by the drive',
        // The field an operator actually fat-fingers. One bad amount must not cost them the other six.
        revenueMicros: '1,200',
      }),
    )

    expect(state.result?.ok).toBe(false)
    expect(state.values?.crewNote).toBe('fallen branch by the drive')
    expect(state.values?.revenueMicros).toBe('1,200')
    expect(state.values?.scheduledDate).toBe('2026-09-15')
  })

  it('does not echo values on success, because the form is gone', async () => {
    selectQueue = [UNDER_VISIT_CAP, [crewRow()]]
    returningQueue = [[{ id: 'new-visit', propertyId: PROPERTY_ID }]]

    // A successful create redirects, which Next signals by throwing.
    await expect(
      submitCreateVisitForm(
        {},
        formDataFrom({
          propertyId: PROPERTY_ID,
          divisionId: DIVISION_ID,
          serviceType: 'mowing',
          scheduledDate: '2026-09-15',
          crewId: CREW_ID,
        }),
      ),
    ).rejects.toThrow(/NEXT_REDIRECT/)
  })
})

describe('cross-crew help (TURF-045)', () => {
  beforeEach(() => {
    signIn(officeSession())
  })

  it('records an assist on a completed visit and upserts rather than duplicating', async () => {
    // THE UPSERT IS THE DESIGN, not a convenience. `visit_crew_assists_visit_crew_unique` allows one
    // row per crew per visit, because a second row would double-count that crew's hours in every
    // profitability figure. An operator correcting "actually it was 2 hours" is the EXPECTED second
    // submission, so it has to update — refusing would mean removing the row to fix a typo.
    selectQueue = [[visitRow({ status: 'complete' })], [crewRow({ id: OTHER_CREW_ID, name: 'Crew 1' })]]

    const result = await recordVisitAssist(ASSIST_INPUT)

    expect(result.ok).toBe(true)
    const insert = recorded.find((entry) => entry.kind === 'insert')
    expect(insert?.table).toBe('visit_crew_assists')
    // BOTH crew columns, as the composite FK requires — the label comes off the resolved `crews` row,
    // never from the caller, so the pair cannot disagree (TURF-031).
    expect(insert?.values).toMatchObject({
      visitId: VISIT_ID,
      crewId: OTHER_CREW_ID,
      assistingCrew: 'Crew 1',
      laborHours: '1.25',
      assistingCrewSize: 1,
    })
    expect(recorded.some((entry) => entry.kind === 'onConflictDoUpdate')).toBe(true)
  })

  it('refuses an assist on a visit that is not complete', async () => {
    // An assist records work that happened; on a scheduled stop there is nothing to have helped with.
    // It is also the ordering the costing needs — the visit's own labor_hours is written at
    // completion, so an assist recorded first would sit against a denominator that does not exist.
    selectQueue = [[visitRow({ status: 'scheduled' })]]

    const result = await recordVisitAssist(ASSIST_INPUT)

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('VISIT_NOT_COMPLETE')
    // And it wrote nothing.
    expect(recorded.some((entry) => entry.kind === 'insert')).toBe(false)
  })

  it('refuses to credit the crew already booked on the visit', async () => {
    // "Crew 2 helped Crew 2" would add that crew's hours to their own total twice, through two
    // separate statements that cannot see each other. THE UNIQUE INDEX CANNOT CATCH THIS — the
    // (visit, crew) pair is perfectly legal as far as the index is concerned, which is why the check
    // is here rather than left to the database.
    selectQueue = [[visitRow({ status: 'complete', crewId: CREW_ID })]]

    const result = await recordVisitAssist({ ...ASSIST_INPUT, crewId: CREW_ID })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('CREW_ALREADY_ON_VISIT')
    expect(result.error.fields?.crewId).toBeDefined()
    expect(recorded.some((entry) => entry.kind === 'insert')).toBe(false)
  })

  it('refuses a retired crew with a field error, not a constraint violation', async () => {
    selectQueue = [[visitRow({ status: 'complete' })], [crewRow({ id: OTHER_CREW_ID, isActive: false })]]

    const result = await recordVisitAssist(ASSIST_INPUT)

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('CREW_NOT_ASSIGNABLE')
  })

  it('accepts hours with no headcount, which is the schema asymmetry', async () => {
    // `visit_crew_assists_size_needs_hours` permits hours without a headcount and refuses the
    // reverse: 3 people for an unknown duration cannot be added to anyone's worker-hours, while
    // hours alone still move the total. The office often knows a crew came for the afternoon
    // without knowing whether two or three of them did.
    selectQueue = [[visitRow({ status: 'complete' })], [crewRow({ id: OTHER_CREW_ID, name: 'Crew 1' })]]

    const result = await recordVisitAssist({ ...ASSIST_INPUT, assistingCrewSize: '' })

    expect(result.ok).toBe(true)
    const insert = recorded.find((entry) => entry.kind === 'insert')
    expect(insert?.values).toMatchObject({ assistingCrewSize: null })
  })

  it('refuses a headcount with no hours', async () => {
    // The other direction, refused by the schema AND here — so the operator gets a field error
    // rather than a 500 from a check constraint (ADR-0003).
    const result = await recordVisitAssist({
      visitId: VISIT_ID,
      crewId: OTHER_CREW_ID,
      laborHours: '',
      assistingCrewSize: 3,
    })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('VALIDATION_FAILED')
    expect(result.error.fields?.laborHours).toBeDefined()
  })

  it('refuses a zero-hour assist, which would record nothing', async () => {
    // Unlike `visits.labor_hours`, where '0' is legal and honest for a 90-second salt pass, an assist
    // of zero hours moves no number at all. It is a row that looks like progress and does nothing.
    const result = await recordVisitAssist({ ...ASSIST_INPUT, laborHours: '0' })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('VALIDATION_FAILED')
    expect(result.error.fields?.laborHours).toContain('records nothing')
  })

  it('removes an assist by (visit, crew) and revalidates the board', async () => {
    selectQueue = [[visitRow({ status: 'complete' })]]

    const result = await removeVisitAssist({ visitId: VISIT_ID, crewId: OTHER_CREW_ID })

    expect(result.ok).toBe(true)
    const deleted = recorded.find((entry) => entry.kind === 'delete')
    expect(deleted?.table).toBe('visit_crew_assists')
  })

  it('the form adapter preserves what the operator typed on a rejected attempt', async () => {
    // Never lose user input on failure (docs/standards.md). A rejected assist must echo the hours
    // back, or the operator retypes a number they already read off a paper log.
    const form = new FormData()
    form.set('visitId', VISIT_ID)
    form.set('crewId', OTHER_CREW_ID)
    form.set('laborHours', 'not a number')
    form.set('assistingCrewSize', '2')

    const state = await submitRecordVisitAssistForm({}, form)

    expect(state.result?.ok).toBe(false)
    expect(state.values).toMatchObject({ laborHours: 'not a number', assistingCrewSize: '2' })
  })
})
