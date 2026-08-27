import { describe, expect, it } from 'vitest'

import {
  chainKeyOf,
  backoffMsForAttempt,
  classifySendOutcome,
  isResendable,
  MAX_ATTEMPTS,
  nextWakeAt,
  type OutboxEntry,
  readyChainHeads,
  toSendRequest,
} from './outbox-entry'
import {
  createMemoryOutboxStore,
  upgradeLegacyRecord,
  type OutboxStore,
} from './outbox-store'
import { createOutbox, type Outbox, type OutboxDeps } from './outbox'
import type { SendOutcome, SendRequest } from './outbox-entry'

// A controllable world. Every dependency the outbox has on the environment — clock, ids, radio,
// timers — is injected, so these tests exercise the REAL state machine rather than a mock of it.
// The only thing faked is the boundary.

type Harness = {
  outbox: Outbox
  store: OutboxStore
  sent: SendRequest[]
  /** Replies, consumed in order. Falls back to a plain success. A function may throw to simulate
   *  a dead radio. */
  replies: (SendOutcome | (() => SendOutcome))[]
  advance(ms: number): Promise<void>
  setOnline(value: boolean): void
  deps: OutboxDeps
}

function harness(options: { store?: OutboxStore; isOnline?: boolean } = {}): Harness {
  const store = options.store ?? createMemoryOutboxStore()
  const sent: SendRequest[] = []
  const replies: (SendOutcome | (() => SendOutcome))[] = []
  let clock = Date.parse('2026-01-13T23:52:00Z')
  let online = options.isOnline ?? true
  let counter = 0
  let timers: { at: number; callback: () => void }[] = []

  const deps: OutboxDeps = {
    store,
    async send(request) {
      sent.push(request)
      const reply = replies.shift()
      if (reply === undefined) {
        return { ok: true, data: { visitId: String(request.input.visitId), wasAlreadyApplied: false } }
      }
      return typeof reply === 'function' ? reply() : reply
    },
    now: () => clock,
    newId: () => `id-${(counter += 1)}`,
    localDate: () => '2026-01-13',
    isOnline: () => online,
    schedule(callback, delayMs) {
      const timer = { at: clock + delayMs, callback }
      timers.push(timer)
      return () => {
        timers = timers.filter((t) => t !== timer)
      }
    },
  }

  const outbox = createOutbox(deps)

  return {
    outbox,
    store,
    sent,
    replies,
    async advance(ms) {
      clock += ms
      const due = timers.filter((t) => t.at <= clock)
      timers = timers.filter((t) => t.at > clock)
      for (const timer of due) timer.callback()
      // Joins whatever pass is already running — `enqueue` and the backoff timer both start one
      // fire-and-forget, and a test has to be able to wait for it to settle.
      await outbox.flush()
    },
    setOnline(value) {
      online = value
    },
    deps,
  }
}

const VISIT_A = '11111111-1111-4111-8111-111111111111'
const VISIT_B = '22222222-2222-4222-8222-222222222222'

function completionPayload(overrides: Record<string, unknown> = {}) {
  return {
    assignedCrew: 'Crew 1',
    arrivalAt: '2026-01-13T23:30:00Z',
    departureAt: '2026-01-13T23:52:00Z',
    laborHours: '0.37',
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// Enqueue: durability and the refusals
// ---------------------------------------------------------------------------

describe('enqueue', () => {
  it('persists the entry before any network attempt', async () => {
    const h = harness({ isOnline: false })

    await h.outbox.enqueue({ target: { kind: 'visit', visitId: VISIT_A }, action: 'completeVisit', payload: completionPayload() })

    // Offline, so nothing was sent — but the write is already durable. This is the ticket's central
    // failure: a completion that lived only in React state and evaporated on force-close.
    expect(h.sent).toHaveLength(0)
    const stored = await h.store.all()
    expect(stored).toHaveLength(1)
    expect(stored[0]?.state).toBe('pending')
    expect(stored[0]?.target).toEqual({ kind: 'visit', visitId: VISIT_A })
  })

  it('sends workDate on every crew write, so a flush across midnight is not rejected', async () => {
    // The tap is 11:52pm on the 13th. Without workDate, a flush at 12:07am reaches a server whose
    // local date is the 14th and the crew's own completion comes back VISIT_NOT_FOUND.
    const h = harness()

    await h.outbox.enqueue({ target: { kind: 'visit', visitId: VISIT_A }, action: 'startVisit', payload: { arrivalAt: '2026-01-13T23:52:00Z' } })
    await h.advance(0)

    expect(h.sent).toHaveLength(1)
    expect(h.sent[0]?.input.workDate).toBe('2026-01-13')
  })

  it('refuses a money-bearing payload at enqueue rather than at flush', async () => {
    const h = harness()

    for (const key of ['revenueMicros', 'materialsCostMicros', 'materialsBilledMicros']) {
      const result = await h.outbox.enqueue({
        target: { kind: 'visit', visitId: VISIT_A },
        action: 'completeVisit',
        payload: completionPayload({ [key]: '120.00' }),
      })

      expect(result.ok).toBe(false)
      if (result.ok) throw new Error('expected a refusal')
      expect(result.error.code).toBe('OUTBOX_MONEY_NOT_QUEUEABLE')
      expect(result.error.fields?.[key]).toBeDefined()
    }

    // Nothing persisted, nothing sent: the crew is told immediately, not an hour later by a
    // FORBIDDEN that would have discarded the arrival times too.
    expect(await h.store.all()).toHaveLength(0)
    expect(h.sent).toHaveLength(0)
  })

  it('refuses every office-only action', async () => {
    const h = harness()

    for (const action of ['cancelVisit', 'rescheduleVisit', 'createVisit']) {
      const result = await h.outbox.enqueue({ target: { kind: 'visit', visitId: VISIT_A }, action, payload: {} })
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.error.code).toBe('OUTBOX_ACTION_NOT_QUEUEABLE')
    }
    expect(await h.store.all()).toHaveLength(0)
  })

  it('refuses a caller-supplied idempotency key', async () => {
    // A caller generating its own key would generate a fresh one per render, which is the
    // duplicate-record bug the whole design guards against.
    const h = harness()

    const result = await h.outbox.enqueue({
      target: { kind: 'visit', visitId: VISIT_A },
      action: 'skipVisit',
      payload: { reason: 'rain', idempotencyKey: 'caller-made-this-up' },
    })

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('OUTBOX_RESERVED_FIELD')
  })

  it('does not touch the tap timestamps on the way to the wire', async () => {
    // Any new Date() in the flush path would overwrite an arrival captured at the address with the
    // sync time. On a snow visit those timestamps ARE the liability documentation.
    const h = harness({ isOnline: false })
    const payload = completionPayload()

    await h.outbox.enqueue({ target: { kind: 'visit', visitId: VISIT_A }, action: 'completeVisit', payload })

    h.setOnline(true)
    await h.advance(9 * 60 * 60 * 1000)
    await h.outbox.flush()

    expect(h.sent[0]?.input.arrivalAt).toBe(payload.arrivalAt)
    expect(h.sent[0]?.input.departureAt).toBe(payload.departureAt)
  })

  it('keeps laborHours of zero, because a four-minute salt pass is real', async () => {
    const h = harness()

    await h.outbox.enqueue({
      target: { kind: 'visit', visitId: VISIT_A },
      action: 'completeVisit',
      payload: completionPayload({ laborHours: '0' }),
    })
    await h.advance(0)

    expect(h.sent[0]?.input.laborHours).toBe('0')
  })
})

// ---------------------------------------------------------------------------
// Idempotency
// ---------------------------------------------------------------------------

describe('idempotency key', () => {
  it('is generated once per intent and reused on every retry', async () => {
    const h = harness()
    h.replies.push(() => {
      throw new Error('radio dead')
    })

    await h.outbox.enqueue({ target: { kind: 'visit', visitId: VISIT_A }, action: 'startVisit', payload: { arrivalAt: '2026-01-13T23:52:00Z' } })
    await h.advance(0)
    await h.advance(2_000)

    expect(h.sent.length).toBeGreaterThanOrEqual(2)
    const keys = new Set(h.sent.map((request) => request.input.idempotencyKey))
    // ONE key across attempts. A fresh key per attempt is the mistake that makes every lost
    // response a duplicate visit_status_events row.
    expect(keys.size).toBe(1)
  })

  it('survives a simulated reload — the same key is read back out of storage', async () => {
    const store = createMemoryOutboxStore()
    const first = harness({ store, isOnline: false })

    await first.outbox.enqueue({ target: { kind: 'visit', visitId: VISIT_A }, action: 'completeVisit', payload: completionPayload() })
    const keyBeforeReload = (await store.all())[0]?.idempotencyKey
    first.outbox.stop()

    // A new outbox over the SAME durable store: a force-close and relaunch.
    const second = harness({ store })
    await second.outbox.start()
    await second.advance(0)

    expect(second.sent).toHaveLength(1)
    expect(second.sent[0]?.input.idempotencyKey).toBe(keyBeforeReload)
  })

  it('treats wasAlreadyApplied as a silent success and removes the entry', async () => {
    const h = harness()
    h.replies.push({ ok: true, data: { visitId: VISIT_A, wasAlreadyApplied: true } })

    await h.outbox.enqueue({ target: { kind: 'visit', visitId: VISIT_A }, action: 'skipVisit', payload: { reason: 'rain' } })
    await h.advance(0)

    expect(await h.store.all()).toHaveLength(0)
    expect(h.outbox.snapshot().queuedCount).toBe(0)
    // Not blocked, not surfaced. A crew shown "already saved" reads it as an error and taps again.
    expect(h.outbox.snapshot().blockedCount).toBe(0)
  })

  it('produces exactly one queue entry for one intent even when the flush replays it', async () => {
    const h = harness()
    h.replies.push(() => {
      throw new Error('timeout')
    })
    h.replies.push({ ok: true, data: { visitId: VISIT_A, wasAlreadyApplied: true } })

    await h.outbox.enqueue({ target: { kind: 'visit', visitId: VISIT_A }, action: 'startVisit', payload: { arrivalAt: '2026-01-13T23:52:00Z' } })
    await h.advance(0)
    expect(await h.store.all()).toHaveLength(1)

    await h.advance(2_000)
    expect(await h.store.all()).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
// inflight recovery
// ---------------------------------------------------------------------------

describe('inflight recovery', () => {
  it('re-sends an inflight entry on startup rather than reconciling server state', async () => {
    // Battery died between the request going out and the response arriving. We cannot know which
    // side of the commit it died on, and we do not ask: the unique index already decided.
    const store = createMemoryOutboxStore([interrupted()])
    const h = harness({ store })
    h.replies.push({ ok: true, data: { visitId: VISIT_A, wasAlreadyApplied: true } })

    await h.outbox.start()
    await h.advance(0)

    expect(h.sent).toHaveLength(1)
    expect(h.sent[0]?.input.idempotencyKey).toBe('key-interrupted')
    expect(await store.all()).toHaveLength(0)
  })

  it('re-sends an inflight entry regardless of any backoff deadline', () => {
    const entry = { ...interrupted(), nextAttemptAt: Number.MAX_SAFE_INTEGER }
    expect(isResendable(entry, 0)).toBe(true)
  })

  it('reports the persisted depth on start before the first send resolves', async () => {
    const store = createMemoryOutboxStore([interrupted()])
    const h = harness({ store, isOnline: false })

    await h.outbox.start()

    // A tablet opened offline shows "1 update queued", not a reassuring blank strip.
    expect(h.outbox.snapshot().queuedCount).toBe(1)
  })
})

function interrupted(): OutboxEntry {
  return {
    id: 'entry-interrupted',
    target: { kind: 'visit', visitId: VISIT_A },
    action: 'completeVisit',
    payload: completionPayload(),
    idempotencyKey: 'key-interrupted',
    tappedAt: '2026-01-13T23:52:00Z',
    crewLocalDate: '2026-01-13',
    attempts: 1,
    lastError: null,
    state: 'inflight',
    blockedReason: null,
    queuedDurationMs: 0,
    nextAttemptAt: null,
    seq: 1,
  }
}

// ---------------------------------------------------------------------------
// Per-visit FIFO
// ---------------------------------------------------------------------------

describe('per-visit ordering', () => {
  it('flushes one visit strictly in tap order', async () => {
    // completeVisit requires in_progress, so a Complete that overtakes its own Start is rejected
    // as an illegal transition and permanently lost.
    const h = harness({ isOnline: false })

    await h.outbox.enqueue({ target: { kind: 'visit', visitId: VISIT_A }, action: 'startVisit', payload: { arrivalAt: '2026-01-13T23:30:00Z' } })
    await h.outbox.enqueue({ target: { kind: 'visit', visitId: VISIT_A }, action: 'completeVisit', payload: completionPayload() })

    h.setOnline(true)
    await h.outbox.flush()

    expect(h.sent.map((request) => request.action)).toEqual(['startVisit', 'completeVisit'])
  })

  it('does not let a blocked entry on one visit stall another visit', async () => {
    // Read as GLOBAL ordering, "flush in order" loses work: stop 3's rejected write would hold
    // stop 4's completion forever.
    const h = harness({ isOnline: false })

    await h.outbox.enqueue({ target: { kind: 'visit', visitId: VISIT_A }, action: 'completeVisit', payload: completionPayload() })
    await h.outbox.enqueue({ target: { kind: 'visit', visitId: VISIT_B }, action: 'completeVisit', payload: completionPayload() })

    h.replies.push({ ok: false, error: { code: 'VISIT_NOT_FOUND', message: 'gone' } })

    h.setOnline(true)
    await h.outbox.flush()

    const stored = await h.store.all()
    const blocked = stored.find((entry) => chainKeyOf(entry.target) === chainKeyOf({ kind: 'visit', visitId: VISIT_A }))
    expect(blocked?.state).toBe('blocked')
    // Visit B went through in the same pass.
    expect(stored.some((entry) => chainKeyOf(entry.target) === chainKeyOf({ kind: 'visit', visitId: VISIT_B }))).toBe(false)
    expect(h.sent).toHaveLength(2)
  })

  it('does not let a backing-off entry on one visit stall another visit', async () => {
    const h = harness({ isOnline: false })

    await h.outbox.enqueue({ target: { kind: 'visit', visitId: VISIT_A }, action: 'skipVisit', payload: { reason: 'rain' } })
    await h.outbox.enqueue({ target: { kind: 'visit', visitId: VISIT_B }, action: 'skipVisit', payload: { reason: 'rain' } })

    h.replies.push(() => {
      throw new Error('radio dead')
    })

    h.setOnline(true)
    await h.outbox.flush()

    const stored = await h.store.all()
    expect(stored).toHaveLength(1)
    expect(stored[0]?.target).toEqual({ kind: 'visit', visitId: VISIT_A })
    expect(stored[0]?.state).toBe('pending')
  })

  it('selects the oldest resendable entry per visit as that visit chain head', () => {
    const entries = [
      chainEntry({ id: 'a2', target: { kind: 'visit', visitId: VISIT_A }, seq: 4 }),
      chainEntry({ id: 'a1', target: { kind: 'visit', visitId: VISIT_A }, seq: 2 }),
      chainEntry({ id: 'b1', target: { kind: 'visit', visitId: VISIT_B }, seq: 3 }),
    ]

    expect(readyChainHeads(entries, 0).map((entry) => entry.id)).toEqual(['a1', 'b1'])
  })

  it('skips a blocked head and does not treat it as a wall for its own visit', () => {
    const entries = [
      chainEntry({ id: 'a1', target: { kind: 'visit', visitId: VISIT_A }, seq: 1, state: 'blocked' }),
      chainEntry({ id: 'a2', target: { kind: 'visit', visitId: VISIT_A }, seq: 2 }),
    ]

    // The Complete gets its own request and its own message, which is more informative to the crew
    // than a silent stall behind a rejected Start.
    expect(readyChainHeads(entries, 0).map((entry) => entry.id)).toEqual(['a2'])
  })

  it('holds a pending entry until its backoff deadline', () => {
    const entries = [chainEntry({ id: 'a1', target: { kind: 'visit', visitId: VISIT_A }, seq: 1, nextAttemptAt: 5_000 })]
    expect(readyChainHeads(entries, 4_999)).toHaveLength(0)
    expect(readyChainHeads(entries, 5_000)).toHaveLength(1)
  })

  // -------------------------------------------------------------------------
  // TURF-060: the odometer log, the first queued action with no visit
  // -------------------------------------------------------------------------

  it('gives every machine-day its own chain, so two trucks do not serialize', () => {
    // THE REASON `target` IS A UNION RATHER THAN A NULLABLE `visitId`. With a null key both readings
    // would collapse into ONE chain and only one head would be returned per pass — Truck 2's reading
    // waiting on Truck 1's, for no reason, since the two rows are independent by construction.
    const entries = [
      chainEntry({
        id: 'truck-1',
        target: { kind: 'equipmentLog', equipmentId: 'eq-1', logDate: '2026-01-13' },
        action: 'recordEquipmentLog',
        seq: 1,
      }),
      chainEntry({
        id: 'truck-2',
        target: { kind: 'equipmentLog', equipmentId: 'eq-2', logDate: '2026-01-13' },
        action: 'recordEquipmentLog',
        seq: 2,
      }),
    ]

    expect(readyChainHeads(entries, 0).map((entry) => entry.id)).toEqual(['truck-1', 'truck-2'])
  })

  it('separates the same truck on two dates — the crew closing out after midnight', () => {
    // `logDate` is part of the chain key, not incidental. An overnight snow crew legitimately has
    // yesterday's and today's machine-day open at once, and one must not stall the other.
    const entries = [
      chainEntry({
        id: 'yesterday',
        target: { kind: 'equipmentLog', equipmentId: 'eq-1', logDate: '2026-01-13' },
        action: 'recordEquipmentLog',
        seq: 1,
      }),
      chainEntry({
        id: 'today',
        target: { kind: 'equipmentLog', equipmentId: 'eq-1', logDate: '2026-01-14' },
        action: 'recordEquipmentLog',
        seq: 2,
      }),
    ]

    expect(readyChainHeads(entries, 0)).toHaveLength(2)
  })

  it('never collides a visit id with an equipment id', () => {
    // The key is prefixed by kind. Were it the bare id, a uuid reused across the two spaces would
    // put a visit transition and an odometer reading in one FIFO chain.
    expect(chainKeyOf({ kind: 'visit', visitId: VISIT_A })).not.toBe(
      chainKeyOf({ kind: 'equipmentLog', equipmentId: VISIT_A, logDate: '2026-01-13' }),
    )
  })

  it('keeps a blocked reading from stalling the truck beside it', () => {
    const entries = [
      chainEntry({
        id: 'stuck',
        target: { kind: 'equipmentLog', equipmentId: 'eq-1', logDate: '2026-01-13' },
        action: 'recordEquipmentLog',
        seq: 1,
        state: 'blocked',
      }),
      chainEntry({
        id: 'fine',
        target: { kind: 'equipmentLog', equipmentId: 'eq-2', logDate: '2026-01-13' },
        action: 'recordEquipmentLog',
        seq: 2,
      }),
    ]

    expect(readyChainHeads(entries, 0).map((entry) => entry.id)).toEqual(['fine'])
  })
})

function chainEntry(overrides: Partial<OutboxEntry>): OutboxEntry {
  return { ...interrupted(), state: 'pending', ...overrides }
}

// ---------------------------------------------------------------------------
// Three-way outcome classification
// ---------------------------------------------------------------------------

describe('outcome classification', () => {
  it('treats a permanent rejection as blocked and stops retrying', () => {
    for (const code of [
      'VISIT_NOT_FOUND',
      'VALIDATION_FAILED',
      'VISIT_ILLEGAL_TRANSITION',
      'VISIT_TERMINAL_STATE',
      'FORBIDDEN',
      'UNAUTHENTICATED',
    ]) {
      const decision = classifySendOutcome({ ok: false, error: { code, message: 'no' } })
      expect(decision).toMatchObject({ kind: 'blocked', reason: 'rejected' })
    }
  })

  it('treats an unrecognised code as retryable, because blocking loses a liability record', () => {
    const decision = classifySendOutcome({ ok: false, error: { code: 'WEIRD_NEW_CODE', message: '?' } })
    expect(decision.kind).toBe('retry')
  })

  it('treats VISIT_CHANGED_CONCURRENTLY as superseded, not as a failure to save', () => {
    const decision = classifySendOutcome({
      ok: false,
      error: { code: 'VISIT_CHANGED_CONCURRENTLY', message: 'someone else' },
    })
    expect(decision).toMatchObject({ kind: 'blocked', reason: 'superseded' })
  })

  it('treats wasAlreadyApplied as applied', () => {
    expect(
      classifySendOutcome({ ok: true, data: { visitId: VISIT_A, wasAlreadyApplied: true } }),
    ).toEqual({ kind: 'applied', wasAlreadyApplied: true })
  })
})

describe('blocked entries', () => {
  it('keeps the full payload forever after a permanent rejection', async () => {
    const h = harness()
    h.replies.push({ ok: false, error: { code: 'VISIT_NOT_FOUND', message: 'canceled office-side' } })
    const payload = completionPayload()

    await h.outbox.enqueue({ target: { kind: 'visit', visitId: VISIT_A }, action: 'completeVisit', payload })
    await h.advance(0)

    const stored = await h.store.all()
    expect(stored).toHaveLength(1)
    expect(stored[0]?.state).toBe('blocked')
    expect(stored[0]?.blockedReason).toBe('rejected')
    // The only surviving record of what happened at that address.
    expect(stored[0]?.payload).toMatchObject(payload)
    expect(h.outbox.snapshot().blockedCount).toBe(1)
    // Blocked is NOT counted as queued: it is not syncing, and saying so would promise a retry
    // that never comes.
    expect(h.outbox.snapshot().queuedCount).toBe(0)
  })

  it('never re-sends a blocked entry', async () => {
    const h = harness()
    h.replies.push({ ok: false, error: { code: 'VALIDATION_FAILED', message: 'bad' } })

    await h.outbox.enqueue({ target: { kind: 'visit', visitId: VISIT_A }, action: 'skipVisit', payload: { reason: 'rain' } })
    await h.advance(0)
    const sentAfterBlock = h.sent.length

    await h.outbox.flush()
    await h.advance(60 * 60 * 1000)

    expect(h.sent).toHaveLength(sentAfterBlock)
  })

  it('marks a superseded completion informationally, preserving the losing payload', async () => {
    const h = harness()
    h.replies.push({
      ok: false,
      error: { code: 'VISIT_CHANGED_CONCURRENTLY', message: 'someone else updated this visit' },
    })
    const payload = completionPayload()

    await h.outbox.enqueue({ target: { kind: 'visit', visitId: VISIT_A }, action: 'completeVisit', payload })
    await h.advance(0)

    const stored = await h.store.all()
    expect(stored[0]?.blockedReason).toBe('superseded')
    expect(stored[0]?.payload).toMatchObject(payload)
    // No reconciling read of server state was attempted.
    expect(h.sent).toHaveLength(1)
  })
})

// ---------------------------------------------------------------------------
// Retry and backoff
// ---------------------------------------------------------------------------

describe('retry', () => {
  it('backs off and blocks after the attempt cap, keeping a retryable flavour', async () => {
    const h = harness()
    for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
      h.replies.push(() => {
        throw new Error('radio dead')
      })
    }

    await h.outbox.enqueue({ target: { kind: 'visit', visitId: VISIT_A }, action: 'skipVisit', payload: { reason: 'rain' } })
    await h.advance(0)

    for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt += 1) {
      await h.advance(backoffMsForAttempt(attempt))
    }

    expect(h.sent).toHaveLength(MAX_ATTEMPTS)
    const stored = await h.store.all()
    expect(stored[0]?.state).toBe('blocked')
    // Distinguished from 'rejected': this write is still UNSENT, which is a different thing to
    // tell the crew than "the office canceled it".
    expect(stored[0]?.blockedReason).toBe('retries_exhausted')
    expect(stored[0]?.payload).toMatchObject({ reason: 'rain' })
  })

  it('does not burn an attempt while offline', async () => {
    const h = harness({ isOnline: false })

    await h.outbox.enqueue({ target: { kind: 'visit', visitId: VISIT_A }, action: 'skipVisit', payload: { reason: 'rain' } })
    await h.outbox.flush()
    await h.outbox.flush()

    const stored = await h.store.all()
    expect(h.sent).toHaveLength(0)
    expect(stored[0]?.attempts).toBe(0)
    expect(stored[0]?.state).toBe('pending')
  })

  it('records how long an entry sat queued, for later clock-skew analysis', async () => {
    const h = harness({ isOnline: false })
    await h.outbox.enqueue({
      target: { kind: 'visit', visitId: VISIT_A },
      action: 'completeVisit',
      payload: completionPayload(),
      tappedAt: '2026-01-13T23:52:00Z',
    })

    h.replies.push({ ok: false, error: { code: 'VISIT_NOT_FOUND', message: 'gone' } })
    h.setOnline(true)
    await h.advance(15 * 60 * 1000)
    await h.outbox.flush()

    expect((await h.store.all())[0]?.queuedDurationMs).toBe(15 * 60 * 1000)
  })

  it('arms exactly one wake-up, at the soonest deadline', () => {
    const entries = [
      chainEntry({ id: 'a', target: { kind: 'visit', visitId: VISIT_A }, seq: 1, nextAttemptAt: 9_000 }),
      chainEntry({ id: 'b', target: { kind: 'visit', visitId: VISIT_B }, seq: 2, nextAttemptAt: 3_000 }),
      chainEntry({ id: 'c', target: { kind: 'visit', visitId: VISIT_B }, seq: 3, state: 'blocked', nextAttemptAt: 1 }),
    ]
    expect(nextWakeAt(entries)).toBe(3_000)
  })

  it('has no wake-up when nothing is waiting on a clock', () => {
    expect(nextWakeAt([interrupted()])).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// Subscription surface
// ---------------------------------------------------------------------------

describe('subscription', () => {
  it('notifies subscribers of the depth as it changes', async () => {
    const h = harness({ isOnline: false })
    const depths: number[] = []
    h.outbox.subscribe((snapshot) => depths.push(snapshot.queuedCount))

    await h.outbox.enqueue({ target: { kind: 'visit', visitId: VISIT_A }, action: 'skipVisit', payload: { reason: 'rain' } })
    await h.outbox.enqueue({ target: { kind: 'visit', visitId: VISIT_B }, action: 'skipVisit', payload: { reason: 'rain' } })

    expect(depths.at(-1)).toBe(2)
  })

  it('stops notifying after unsubscribe', async () => {
    const h = harness({ isOnline: false })
    let calls = 0
    const unsubscribe = h.outbox.subscribe(() => (calls += 1))
    unsubscribe()

    await h.outbox.enqueue({ target: { kind: 'visit', visitId: VISIT_A }, action: 'skipVisit', payload: { reason: 'rain' } })

    expect(calls).toBe(0)
  })

  it('surfaces a blocked entry for a visit ahead of its pending ones', async () => {
    const h = harness({ isOnline: false })
    await h.outbox.enqueue({ target: { kind: 'visit', visitId: VISIT_A }, action: 'startVisit', payload: { arrivalAt: '2026-01-13T23:30:00Z' } })
    await h.outbox.enqueue({ target: { kind: 'visit', visitId: VISIT_A }, action: 'completeVisit', payload: completionPayload() })

    h.replies.push({ ok: false, error: { code: 'VISIT_NOT_FOUND', message: 'gone' } })
    h.setOnline(true)
    await h.outbox.flush()

    const entry = h.outbox.entryForVisit(VISIT_A)
    expect(entry?.state).toBe('blocked')
    expect(h.outbox.entryForVisit(VISIT_B)).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// Request shaping
// ---------------------------------------------------------------------------

describe('toSendRequest', () => {
  it('merges the outbox-owned fields over the stored payload', () => {
    const request = toSendRequest(interrupted())

    expect(request.input).toMatchObject({
      // `visitId` on the WIRE, not `target`. The entry stores a target; `toSendRequest` flattens it
      // into the field the Server Action's Zod schema expects.
      visitId: VISIT_A,
      idempotencyKey: 'key-interrupted',
      workDate: '2026-01-13',
      arrivalAt: '2026-01-13T23:30:00Z',
    })
  })

  it('caps the backoff schedule at the last step', () => {
    expect(backoffMsForAttempt(1)).toBe(2_000)
    expect(backoffMsForAttempt(MAX_ATTEMPTS)).toBe(1_800_000)
    expect(backoffMsForAttempt(99)).toBe(1_800_000)
  })

  it('sends an odometer reading with logDate from the TARGET, not the tap date (TURF-060)', () => {
    // THE TRAP THIS PINS. A visit action carries `workDate` — the crew's local date at tap time,
    // which solves the midnight problem. `recordEquipmentLog` carries `logDate`, the work day the
    // reading BELONGS to, and it is part of the row's identity: it is what
    // `unique (equipment_id, log_date)` upserts on.
    //
    // The two must not be conflated. Here the entry was tapped on the 13th (`crewLocalDate`) while
    // the reading is for the 12th — a foreman entering yesterday's dash reading this morning. Taking
    // the tap date would file it against the wrong day and leave the 12th looking unlogged.
    const request = toSendRequest({
      ...interrupted(),
      target: { kind: 'equipmentLog', equipmentId: 'eq-1', logDate: '2026-01-12' },
      action: 'recordEquipmentLog',
      payload: { endMiles: 112_398 },
    })

    expect(request.action).toBe('recordEquipmentLog')
    expect(request.input).toMatchObject({
      equipmentId: 'eq-1',
      logDate: '2026-01-12',
      idempotencyKey: 'key-interrupted',
      endMiles: 112_398,
    })
    // And NOT the visit fields: a `visitId` here would reach a Zod schema that has no such key.
    expect(request.input.visitId).toBeUndefined()
    expect(request.input.workDate).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// TURF-060: queueing a reading end to end
// ---------------------------------------------------------------------------

describe('the odometer log through the queue', () => {
  const TRUCK = 'eq-f250'

  it('queues a reading offline and sends it on reconnect', async () => {
    const h = harness({ isOnline: false })

    const result = await h.outbox.enqueue({
      target: { kind: 'equipmentLog', equipmentId: TRUCK, logDate: '2026-01-13' },
      action: 'recordEquipmentLog',
      payload: { startMiles: 112_340, endMiles: 112_398 },
    })

    expect(result.ok).toBe(true)
    expect(h.sent).toHaveLength(0)
    // Durable before any attempt — the same guarantee a visit write gets. A dash reading entered at
    // 6pm in a dead spot must survive the drive back.
    expect(await h.store.all()).toHaveLength(1)

    h.setOnline(true)
    await h.advance(0)

    expect(h.sent).toHaveLength(1)
    expect(h.sent[0]?.action).toBe('recordEquipmentLog')
    expect(h.sent[0]?.input).toMatchObject({ equipmentId: TRUCK, logDate: '2026-01-13' })
    expect(await h.store.all()).toHaveLength(0)
  })

  it('refuses a payload carrying equipmentId or logDate — the outbox owns both', async () => {
    // Both come from the TARGET. A payload copy could disagree with it, which would upsert a
    // different row than the chain is keyed by — so a replay would write a SECOND reading instead of
    // updating the first, defeating the unique index that makes this safe to queue at all.
    const h = harness()

    for (const key of ['equipmentId', 'logDate']) {
      const result = await h.outbox.enqueue({
        target: { kind: 'equipmentLog', equipmentId: TRUCK, logDate: '2026-01-13' },
        action: 'recordEquipmentLog',
        payload: { endMiles: 112_398, [key]: 'something-else' },
      })

      expect(result.ok).toBe(false)
      if (result.ok) throw new Error('expected a refusal')
      expect(result.error.code).toBe('OUTBOX_RESERVED_FIELD')
    }

    expect(await h.store.all()).toHaveLength(0)
  })

  it('treats a permanent equipment rejection as blocked rather than retrying it', async () => {
    // A reading for a machine the crew does not hold will never succeed on a retry, and six attempts
    // over 40 minutes on a tablet radio is the cost of guessing wrong.
    const h = harness()
    h.replies.push({
      ok: false,
      error: { code: 'EQUIPMENT_NOT_FOUND', message: 'That equipment could not be found.' },
    })

    await h.outbox.enqueue({
      target: { kind: 'equipmentLog', equipmentId: TRUCK, logDate: '2026-01-13' },
      action: 'recordEquipmentLog',
      payload: { endMiles: 112_398 },
    })
    await h.advance(0)

    const stored = await h.store.all()
    expect(stored[0]?.state).toBe('blocked')
    expect(stored[0]?.blockedReason).toBe('rejected')
    expect(h.sent).toHaveLength(1)
  })

  it('finds the queued reading by machine and date, and only that one', async () => {
    const h = harness({ isOnline: false })

    await h.outbox.enqueue({
      target: { kind: 'equipmentLog', equipmentId: TRUCK, logDate: '2026-01-13' },
      action: 'recordEquipmentLog',
      payload: { endMiles: 112_398 },
    })

    expect(h.outbox.entryForTrip(TRUCK, '2026-01-13')?.action).toBe('recordEquipmentLog')
    // A different day and a different truck are different rows, so neither may match.
    expect(h.outbox.entryForTrip(TRUCK, '2026-01-14')).toBeNull()
    expect(h.outbox.entryForTrip('eq-f350', '2026-01-13')).toBeNull()
    // And the visit lookup must not see it: the banner and the stop cards read different keys.
    expect(h.outbox.entryForVisit(TRUCK)).toBeNull()
  })

  it('accepts a reading without a visit ever being involved', async () => {
    // The whole point of the target union: a truck's miles are not a per-stop fact, and the crew
    // recording them may have closed no stop at all on a plowing-only night.
    const h = harness({ isOnline: false })

    await h.outbox.enqueue({
      target: { kind: 'equipmentLog', equipmentId: TRUCK, logDate: '2026-01-13' },
      action: 'recordEquipmentLog',
      payload: { endMiles: 112_398 },
    })

    const stored = await h.store.all()
    expect(stored[0]?.target).toEqual({
      kind: 'equipmentLog',
      equipmentId: TRUCK,
      logDate: '2026-01-13',
    })
  })
})

// ---------------------------------------------------------------------------
// Durability of the store itself
// ---------------------------------------------------------------------------

describe('memory store', () => {
  it('refuses a duplicate id, so a double-tap cannot double-insert', async () => {
    const store = createMemoryOutboxStore([interrupted()])
    await expect(store.append(interrupted())).rejects.toThrow()
  })

  it('derives nextSeq from the persisted maximum, so ordering survives a relaunch', async () => {
    const store = createMemoryOutboxStore([{ ...interrupted(), seq: 7 }])
    expect(await store.nextSeq()).toBe(8)
  })

  it('does not expose its internal objects for outside mutation', async () => {
    const store = createMemoryOutboxStore([interrupted()])
    const read = await store.all()
    const first = read[0]
    if (first === undefined) throw new Error('expected an entry')
    Object.assign(first, { state: 'blocked' })

    expect((await store.all())[0]?.state).toBe('inflight')
  })
})

// ---------------------------------------------------------------------------
// TURF-060: entries written by the PRE-TURF-060 app
// ---------------------------------------------------------------------------

// WHY THIS IS TESTED AT ALL, given `fake-indexeddb` is deliberately not a dependency. The rest of the
// IndexedDB read path is inspectable-by-reading; this function is the one piece whose failure mode is
// a SILENTLY DISCARDED CREW WRITE. A tablet that force-closes during a deploy, or is simply offline
// across one, holds entries in the old `visitId` shape — and dropping them would be data loss caused
// by our own refactor, in the exact records (arrival and departure times) the outbox exists to keep.

describe('legacy entry upgrade', () => {
  const legacy = {
    id: 'entry-old',
    visitId: VISIT_A,
    action: 'completeVisit',
    payload: { arrivalAt: '2026-01-13T23:30:00Z' },
    idempotencyKey: 'key-old',
    tappedAt: '2026-01-13T23:52:00Z',
    crewLocalDate: '2026-01-13',
    attempts: 1,
    lastError: null,
    state: 'inflight',
    blockedReason: null,
    queuedDurationMs: null,
    nextAttemptAt: null,
    seq: 3,
  }

  it('converts a bare visitId into a visit target, keeping everything else', () => {
    const upgraded = upgradeLegacyRecord(legacy) as Record<string, unknown>

    expect(upgraded.target).toEqual({ kind: 'visit', visitId: VISIT_A })
    // The idempotency key above all: it is what makes the replay create one row rather than two.
    expect(upgraded.idempotencyKey).toBe('key-old')
    expect(upgraded.seq).toBe(3)
    expect(upgraded.state).toBe('inflight')
    // And the old field is gone rather than left to disagree with the target.
    expect('visitId' in upgraded).toBe(false)
  })

  it('leaves a current-shape entry untouched', () => {
    const current = interrupted()
    expect(upgradeLegacyRecord(current)).toBe(current)
  })

  it('does not invent a target for an entry that has neither', () => {
    // Genuinely corrupt input still gets skipped by `isEntryRecord` — the upgrade must not manufacture
    // a target and smuggle a malformed entry into the flush.
    const { visitId, ...withoutVisit } = legacy
    void visitId
    const result = upgradeLegacyRecord(withoutVisit) as Record<string, unknown>
    expect(result.target).toBeUndefined()
  })
})
