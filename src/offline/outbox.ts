// THE OFFLINE WRITE OUTBOX (TURF-013). The app's first write path.
//
// THE FAILURE THIS PREVENTS: Maria completes a visit at 1418 Kestrel Ridge at 10:30am on the edge of
// coverage. She locks the phone, drives on, and two stops later force-closes the app to clear a
// frozen map. Before this file existed the completion lived in React `useState` and was simply
// gone; the visit read `in_progress` forever and she re-logged it from memory at 3pm, guessing the
// times. Job costing is the spine of this system (CLAUDE.md), so a guessed arrival time is not a
// small loss — it is fiction in the one record everything else is computed from.
//
// THE ORDER THAT MATTERS: persist, THEN attempt. Never the other way round, and never both
// concurrently. Everything else here is refinement of that one rule.
//
// WHAT IS DELIBERATELY ABSENT:
//   - No periodic polling. A queue that wakes every 30 seconds is a phone dead at 2pm and a crew
//     out until dark.
//   - No Background Sync API. Chromium-only, unavailable on the iPads in this fleet, and it would
//     be a second flush path that cannot be tested.
//   - No read-back of server state to "reconcile" an interrupted send. The unique index on
//     (visit_id, idempotency_key) already reconciled it; see `isResendable`.

import { businessLocalDate } from '@/lib/datetime'
import { err, ok, type Result } from '@/lib/result'
import {
  backoffMsForAttempt,
  classifySendOutcome,
  describeThrown,
  isQueueableAction,
  MAX_ATTEMPTS,
  MAX_CONCURRENT_CHAINS,
  MONEY_PAYLOAD_KEYS,
  nextWakeAt,
  chainKeyOf,
  type OutboxAction,
  type OutboxEntry,
  type OutboxTarget,
  readyChainHeads,
  type SendOutcome,
  type SendRequest,
  toSendRequest,
} from './outbox-entry'
import {
  createIndexedDbOutboxStore,
  createMemoryOutboxStore,
  isIndexedDbAvailable,
  type OutboxStore,
} from './outbox-store'

/** What the outbox needs from the world. Injected so every branch is reachable from a test without
 *  a browser, a network, or a real clock. */
export type OutboxDeps = {
  store: OutboxStore
  /** Sends one request. Returns the action's `Result`; THROWS on a transport failure, which the
   *  classifier treats as retryable. Kept as a function rather than importing the Server Actions
   *  so the module stays pure of the server boundary and testable. */
  send(request: SendRequest): Promise<SendOutcome>
  now(): number
  /** Injected because `crypto.randomUUID` needs a secure context and a test needs determinism. */
  newId(): string
  /** The crew's local business date. Defaults to `businessLocalDate()` — never
   *  `toISOString().slice(0,10)`, which is UTC and returns TOMORROW from 7pm Central. */
  localDate(): string
  /** True when the device believes it has a connection. */
  isOnline(): boolean
  /** Schedules the single backoff wake-up. Returns a cancel function. */
  schedule(callback: () => void, delayMs: number): () => void
}

export type OutboxSnapshot = {
  /** Everything not yet accepted by the server: `pending` + `inflight`. What the banner shows.
   *  Blocked entries are NOT counted here — they are not "syncing", they need a decision. */
  queuedCount: number
  blockedCount: number
  isFlushing: boolean
  entries: readonly OutboxEntry[]
}

/** Fields the outbox sets itself, refused in a caller's payload. See `accept`. */
const RESERVED_FIELDS = [
  'visitId',
  'idempotencyKey',
  'workDate',
  'equipmentId',
  'logDate',
] as const

const EMPTY_SNAPSHOT: OutboxSnapshot = {
  queuedCount: 0,
  blockedCount: 0,
  isFlushing: false,
  entries: [],
}

export type EnqueueInput = {
  /** A visit, or a machine on a date. See `OutboxTarget` for why this is a union rather than a
   *  nullable `visitId`. */
  target: OutboxTarget
  action: OutboxAction | string
  /** The action's own fields. MUST NOT contain any field the outbox owns — see `RESERVED_FIELDS`.
   *  A caller-supplied idempotency key is the bug this whole file guards. */
  payload: Record<string, unknown>
  /** When the crew tapped. Defaults to now, captured HERE — at the boundary, once — so no code
   *  downstream of this call has an excuse to generate a timestamp. */
  tappedAt?: string
}

export type Outbox = {
  /** Persists the intent and returns as soon as it is DURABLE, before any network attempt. The
   *  caller can update its UI the moment this resolves. */
  enqueue(input: EnqueueInput): Promise<Result<OutboxEntry>>
  flush(): Promise<void>
  snapshot(): OutboxSnapshot
  subscribe(listener: (snapshot: OutboxSnapshot) => void): () => void
  /** Reads the persisted queue and re-sends anything interrupted. Called once on mount. */
  start(): Promise<void>
  stop(): void
  entryForVisit(visitId: string): OutboxEntry | null
  /**
   * The queued reading for one machine-day, if any (TURF-060).
   *
   * A SEPARATE LOOKUP RATHER THAN A GENERALISED `entryForTarget`, because the two call sites ask
   * genuinely different questions and each already holds its own key: a stop card knows its visit
   * id, and the odometer banner knows the truck and the date. Both delegate to `pickForChain`, so
   * there is one definition of "which entry the crew would ask about".
   */
  entryForTrip(equipmentId: string, logDate: string): OutboxEntry | null
}

export function createOutbox(deps: OutboxDeps): Outbox {
  let snapshot = EMPTY_SNAPSHOT
  const listeners = new Set<(snapshot: OutboxSnapshot) => void>()

  let isFlushing = false
  /**
   * The in-progress pass, so a concurrent `flush()` can be AWAITED rather than dropped.
   *
   * Returning early from an overlapping flush was the first version and it was wrong: `enqueue`
   * kicks off a flush of its own, so `await outbox.flush()` immediately after a tap resolved
   * before anything had been sent. A caller — the explicit "retry now" tap, or a test — had no way
   * to know when the queue had actually drained.
   */
  let activeFlush: Promise<void> | null = null
  /** Set when a flush is requested while one is running. The re-run happens once at the end rather
   *  than queueing N flushes — three taps in a row must not mean three passes over the whole
   *  queue. */
  let isFlushQueued = false
  let cancelWake: (() => void) | null = null
  let isStopped = false

  function publish(entries: readonly OutboxEntry[]): void {
    let queuedCount = 0
    let blockedCount = 0
    for (const entry of entries) {
      if (entry.state === 'blocked') blockedCount += 1
      else queuedCount += 1
    }
    snapshot = { queuedCount, blockedCount, isFlushing, entries }
    for (const listener of listeners) listener(snapshot)
  }

  async function refresh(): Promise<OutboxEntry[]> {
    const entries = await deps.store.all()
    publish(entries)
    return entries
  }

  function armWake(entries: readonly OutboxEntry[]): void {
    cancelWake?.()
    cancelWake = null
    if (isStopped) return

    const wakeAt = nextWakeAt(entries)
    if (wakeAt === null) return

    // One timer for the whole queue, at the soonest deadline. N timers would defeat the point of
    // the backoff schedule, which is fewer radio wake-ups.
    const delay = Math.max(wakeAt - deps.now(), 0)
    cancelWake = deps.schedule(() => {
      cancelWake = null
      void flush()
    }, delay)
  }

  async function enqueue(input: EnqueueInput): Promise<Result<OutboxEntry>> {
    const accepted = accept(input)
    if (!accepted.ok) return accepted

    const tappedAt = input.tappedAt ?? new Date(deps.now()).toISOString()
    const entry: OutboxEntry = {
      id: deps.newId(),
      target: input.target,
      action: accepted.data,
      payload: { ...input.payload },
      // ONCE PER INTENT, HERE, and persisted with the entry. Never regenerated on a retry: the
      // unique index on (visit_id, idempotency_key) is what makes a replay create one row, and a
      // fresh key per attempt turns every lost response into a duplicate visit event.
      idempotencyKey: deps.newId(),
      tappedAt,
      crewLocalDate: deps.localDate(),
      attempts: 0,
      lastError: null,
      state: 'pending',
      blockedReason: null,
      queuedDurationMs: null,
      nextAttemptAt: null,
      seq: await deps.store.nextSeq(),
    }

    // DURABLE FIRST. If this throws, the caller learns immediately and can keep the crew's own
    // input on screen — which is recoverable. Attempting the network first and persisting after
    // is the failure in the ticket: the write exists only in memory during the exact window a
    // force-close is most likely.
    await deps.store.append(entry)
    await refresh()

    // Fire and forget: enqueue resolves on durability, not on delivery.
    void flush()
    return ok(entry)
  }

  /**
   * Refuse at ENQUEUE, not at flush.
   *
   * A money-bearing or office-only write would come back FORBIDDEN from the server — an hour later,
   * on a tablet, having already told the crew it was saved. That is precisely the ADR-0003 failure
   * mode ("an invoice that looks sent and was not") transplanted into the field. Refusing here
   * makes it a synchronous, visible programming error at the call site instead.
   */
  function accept(input: EnqueueInput): Result<OutboxAction> {
    if (!isQueueableAction(input.action)) {
      return err({
        code: 'OUTBOX_ACTION_NOT_QUEUEABLE',
        message: 'That change has to be made from the office.',
      })
    }

    const money = MONEY_PAYLOAD_KEYS.filter((key) => key in input.payload)
    if (money.length > 0) {
      return err({
        code: 'OUTBOX_MONEY_NOT_QUEUEABLE',
        message: 'Pricing is recorded by the office, not from the field.',
        fields: Object.fromEntries(money.map((key) => [key, 'Not editable in the field.'])),
      })
    }

    // The outbox owns all of these. A caller passing its own idempotency key would be generating one
    // per render, which is the duplicate-record bug this design exists to prevent. `equipmentId` and
    // `logDate` joined the list in TURF-060: both come from the entry's TARGET, and a payload copy
    // could disagree with it — which would upsert a different row than the one the chain is keyed by,
    // so a replay would create a second reading instead of updating the first.
    const reserved = RESERVED_FIELDS.filter((key) => key in input.payload)
    if (reserved.length > 0) {
      return err({
        code: 'OUTBOX_RESERVED_FIELD',
        message: 'That update could not be queued.',
        fields: Object.fromEntries(reserved.map((key) => [key, 'Set by the outbox.'])),
      })
    }

    return ok(input.action)
  }

  async function flush(): Promise<void> {
    if (isStopped) return
    if (activeFlush !== null) {
      isFlushQueued = true
      // Awaited, not dropped: the caller asked for a drained queue and is entitled to know when.
      // The trailing re-run inside `runFlush` covers the entries added after this pass began.
      await activeFlush
      return
    }

    activeFlush = runFlush()
    try {
      await activeFlush
    } finally {
      activeFlush = null
    }
  }

  async function runFlush(): Promise<void> {
    isFlushing = true
    try {
      // Loops because completing one entry unblocks the next in its own chain: a Start and a
      // Complete tapped back to back must both land in a single online flush, not one per trigger.
      for (;;) {
        const entries = await refresh()
        const heads = readyChainHeads(entries, deps.now())
        if (heads.length === 0) break

        // Offline is not a failure, so it must not burn an attempt or extend a backoff. The queue
        // simply waits for the `online` event.
        if (!deps.isOnline()) break

        const batch = heads.slice(0, MAX_CONCURRENT_CHAINS)
        // Distinct visits by construction (`readyChainHeads` returns one head per visit), so these
        // are genuinely independent — one address's blocked entry cannot stall another's.
        const results = await Promise.all(batch.map(attempt))
        if (!results.some((didProgress) => didProgress)) break
      }
    } finally {
      isFlushing = false
      const entries = await refresh()
      armWake(entries)
    }

    if (isFlushQueued) {
      isFlushQueued = false
      await runFlush()
    }
  }

  /** One send. Returns whether the queue changed, so the flush loop knows to look again. */
  async function attempt(entry: OutboxEntry): Promise<boolean> {
    const startedAt = deps.now()
    const inflight: OutboxEntry = {
      ...entry,
      state: 'inflight',
      attempts: entry.attempts + 1,
      // Recorded before the send so field-scout's clock-skew question is answerable even if the
      // process dies mid-flight: how long this sat between the tap and the wire.
      queuedDurationMs: startedAt - Date.parse(entry.tappedAt),
      nextAttemptAt: null,
    }
    // Marked inflight DURABLY before the request leaves. If the battery dies now, the next start
    // finds an `inflight` entry and re-sends it — safe, because the key is the same one.
    await deps.store.put(inflight)
    publish(await deps.store.all())

    let outcome: SendOutcome
    try {
      // `toSendRequest` merges visitId, idempotencyKey and workDate over the payload. The
      // timestamps inside the payload are NOT touched here: any `new Date()` in this function
      // would overwrite an arrival time captured at the address with the sync time, and on a snow
      // visit those timestamps ARE the liability documentation.
      outcome = await deps.send(toSendRequest(inflight))
    } catch (cause) {
      await onRetryable(inflight, describeThrown(cause))
      return true
    }

    const decision = classifySendOutcome(outcome)

    if (decision.kind === 'applied') {
      // Removed silently, including when `wasAlreadyApplied` is true. That flag means the
      // idempotency key did its job after a lost response; showing the crew anything about it
      // would read as an error and invite another tap.
      await deps.store.remove(inflight.id)
      return true
    }

    if (decision.kind === 'blocked') {
      await deps.store.put({
        ...inflight,
        state: 'blocked',
        blockedReason: decision.reason,
        lastError: decision.message,
        nextAttemptAt: null,
      })
      return true
    }

    await onRetryable(inflight, decision.message)
    return true
  }

  async function onRetryable(entry: OutboxEntry, message: string): Promise<void> {
    if (entry.attempts >= MAX_ATTEMPTS) {
      // Blocked, but with a retryable flavour: this write is still UNSENT, which is a different
      // thing to tell the crew than "the office canceled it". The payload is kept forever either
      // way — it is the only surviving record of what happened at that address.
      await deps.store.put({
        ...entry,
        state: 'blocked',
        blockedReason: 'retries_exhausted',
        lastError: message,
        nextAttemptAt: null,
      })
      return
    }

    await deps.store.put({
      ...entry,
      state: 'pending',
      lastError: message,
      nextAttemptAt: deps.now() + backoffMsForAttempt(entry.attempts),
    })
  }

  /**
   * The entry the crew would ask about, for one chain.
   *
   * A blocked one FIRST, because it needs a decision; otherwise the head of the chain. Not the
   * newest — the oldest unsent one is the one whose absence from the office's screen is causing the
   * phone call.
   */
  function pickForChain(key: string): OutboxEntry | null {
    const forChain = snapshot.entries.filter((entry) => chainKeyOf(entry.target) === key)
    return (
      forChain.find((entry) => entry.state === 'blocked') ??
      forChain.reduce<OutboxEntry | null>(
        (oldest, entry) => (oldest === null || entry.seq < oldest.seq ? entry : oldest),
        null,
      )
    )
  }

  return {
    enqueue,
    flush,
    snapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async start() {
      isStopped = false
      // Publishes the persisted depth BEFORE flushing, so a tablet opened offline immediately
      // shows "3 updates queued" rather than a reassuring blank strip.
      await refresh()
      await flush()
    },
    stop() {
      isStopped = true
      cancelWake?.()
      cancelWake = null
    },
    entryForVisit(visitId) {
      return pickForChain(chainKeyOf({ kind: 'visit', visitId }))
    },
    entryForTrip(equipmentId, logDate) {
      return pickForChain(chainKeyOf({ kind: 'equipmentLog', equipmentId, logDate }))
    },
  }
}

// ---------------------------------------------------------------------------
// The browser wiring
// ---------------------------------------------------------------------------

/**
 * FLUSH TRIGGERS, and no others:
 *   1. `visibilitychange` to visible — the crew came back to the app, which is when they are
 *      looking at the banner and when the radio is most likely already awake.
 *   2. the `online` event.
 *   3. an explicit tap (`flushNow`).
 *   4. the backoff timer.
 *
 * Notably NOT `setInterval`. See the header.
 */
export function attachOutboxTriggers(outbox: Outbox): () => void {
  const onVisible = () => {
    if (document.visibilityState === 'visible') void outbox.flush()
  }
  const onOnline = () => void outbox.flush()

  document.addEventListener('visibilitychange', onVisible)
  window.addEventListener('online', onOnline)

  return () => {
    document.removeEventListener('visibilitychange', onVisible)
    window.removeEventListener('online', onOnline)
  }
}

export function browserOutboxDeps(
  send: OutboxDeps['send'],
  overrides: Partial<OutboxDeps> = {},
): OutboxDeps {
  return {
    // Falls back to memory rather than throwing. A tablet in private-browsing mode loses the
    // queue on close, which is bad — but a Complete button that throws on tap is worse, and the
    // banner still reports the depth honestly while the app is open.
    store: isIndexedDbAvailable() ? createIndexedDbOutboxStore() : createMemoryOutboxStore(),
    send,
    now: () => Date.now(),
    newId: () => crypto.randomUUID(),
    localDate: () => businessLocalDate(),
    // `navigator.onLine === true` only means a network interface exists, not that our server is
    // reachable — so it is used ONLY to skip a pointless attempt, never to declare success.
    isOnline: () => (typeof navigator === 'undefined' ? true : navigator.onLine),
    schedule: (callback, delayMs) => {
      const handle = setTimeout(callback, delayMs)
      return () => clearTimeout(handle)
    },
    ...overrides,
  }
}
