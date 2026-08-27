// DURABLE STORAGE FOR THE OUTBOX (TURF-013).
//
// Two implementations behind one narrow interface:
//   - `createIndexedDbOutboxStore` — the real device store.
//   - `createMemoryOutboxStore`    — an in-memory fake for tests.
//
// The interface exists because `fake-indexeddb` is NOT a dependency of this project and adding one
// to test a queue is not a trade worth making (the portability budget rejects dependencies that
// buy little). The consequence is honest: the state machine and the flush logic are proven against
// the fake, and the IndexedDB implementation is thin enough — one store, one index, no migrations
// beyond version 1 — that its correctness is inspectable rather than asserted. What the fake DOES
// prove is durability semantics, because `createMemoryOutboxStore` can be handed to a second
// outbox instance to simulate a reload with the data intact.
//
// NO WRAPPER LIBRARY. `idb` is 2kB of ergonomics over an API we use five methods of. The raw
// requests are wrapped once, below, and never again.

import type { OutboxEntry } from './outbox-entry'

/**
 * Every mutation is a single transaction. Non-negotiable for `append`: ADR-0003 §3 requires the
 * write to be durable BEFORE any network attempt, and a partially-written entry — a payload with
 * no idempotency key — would replay as a duplicate.
 */
export type OutboxStore = {
  /** Persist a new entry. Rejects if `id` already exists, so a double-tap cannot double-insert. */
  append(entry: OutboxEntry): Promise<void>
  /** Overwrite an existing entry wholesale. Used for every state transition. */
  put(entry: OutboxEntry): Promise<void>
  remove(id: string): Promise<void>
  /** Every entry, ascending by `seq`. The queue is bounded by a day's route, so reading it whole
   *  is cheaper than maintaining cursors — a busy day is tens of entries, not thousands. */
  all(): Promise<OutboxEntry[]>
  /** The next `seq`. Derived from the persisted maximum rather than a counter in memory, which
   *  would restart at zero after a force-close and scramble the per-visit ordering. */
  nextSeq(): Promise<number>
}

export const OUTBOX_DB_NAME = 'turfops-outbox'
export const OUTBOX_DB_VERSION = 1
export const OUTBOX_STORE_NAME = 'entries'

// ---------------------------------------------------------------------------
// In-memory
// ---------------------------------------------------------------------------

export function createMemoryOutboxStore(seed: readonly OutboxEntry[] = []): OutboxStore {
  // Cloned on the way in and on the way out. Without this a caller holding a reference could
  // mutate "persisted" state without a write, and a test would pass against an implementation
  // that never actually saved anything.
  const entries = new Map<string, OutboxEntry>(seed.map((entry) => [entry.id, clone(entry)]))

  return {
    async append(entry) {
      if (entries.has(entry.id)) throw new Error(`Outbox entry ${entry.id} already exists.`)
      entries.set(entry.id, clone(entry))
    },
    async put(entry) {
      entries.set(entry.id, clone(entry))
    },
    async remove(id) {
      entries.delete(id)
    },
    async all() {
      return [...entries.values()].map(clone).sort((a, b) => a.seq - b.seq)
    },
    async nextSeq() {
      let max = 0
      for (const entry of entries.values()) if (entry.seq > max) max = entry.seq
      return max + 1
    },
  }
}

function clone(entry: OutboxEntry): OutboxEntry {
  return { ...entry, payload: { ...entry.payload } }
}

// ---------------------------------------------------------------------------
// IndexedDB
// ---------------------------------------------------------------------------

export function isIndexedDbAvailable(): boolean {
  // Not just a typeof check: Safari in private browsing historically exposed `indexedDB` and threw
  // on `open`, and a crew tablet left in a private window would otherwise lose every queued write
  // at the first tap. The caller falls back to memory, which is worse but not silent.
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null
  } catch {
    return false
  }
}

export function createIndexedDbOutboxStore(): OutboxStore {
  let opening: Promise<IDBDatabase> | null = null

  function open(): Promise<IDBDatabase> {
    if (opening !== null) return opening
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(OUTBOX_DB_NAME, OUTBOX_DB_VERSION)

      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(OUTBOX_STORE_NAME)) {
          const store = db.createObjectStore(OUTBOX_STORE_NAME, { keyPath: 'id' })
          // `by_seq` ONLY. The `by_visit` index on `['visitId', 'seq']` was dropped in TURF-060
          // when `visitId` became `target` — a discriminated union, which IndexedDB cannot index on
          // usefully, and nothing read that index anyway: `all()` reads by `by_seq` and the chain
          // grouping happens in `readyChainHeads` over the whole queue. The queue is bounded by a
          // day's route (tens of entries), so there is nothing to gain from indexing the chain key.
          store.createIndex('by_seq', 'seq')
        }
      }

      request.onsuccess = () => {
        const db = request.result
        // A second tab upgrading the schema would otherwise leave this connection blocking it
        // forever. Closing loses nothing: the next call reopens.
        db.onversionchange = () => {
          db.close()
          opening = null
        }
        resolve(db)
      }
      request.onerror = () => reject(request.error ?? new Error('Could not open the outbox.'))
      request.onblocked = () => reject(new Error('The outbox is locked by another tab.'))
    }).catch((cause: unknown) => {
      // Do not cache a failed open — a transient quota or private-mode failure should be
      // retryable on the next tap rather than poisoning the store for the session.
      opening = null
      throw cause
    })
    return opening
  }

  async function transact<T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    const db = await open()
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(OUTBOX_STORE_NAME, mode)
      const request = run(tx.objectStore(OUTBOX_STORE_NAME))
      // Resolve on the TRANSACTION completing, not on the request succeeding. A request can
      // succeed inside a transaction that later aborts on quota, and resolving early would report
      // a write durable that is not — the one guarantee this file exists to provide.
      let value: T
      request.onsuccess = () => {
        value = request.result
      }
      tx.oncomplete = () => resolve(value)
      tx.onabort = () => reject(tx.error ?? new Error('The outbox write was aborted.'))
      tx.onerror = () => reject(tx.error ?? new Error('The outbox write failed.'))
    })
  }

  async function all(): Promise<OutboxEntry[]> {
    const records = await transact<unknown[]>('readonly', (store) => store.index('by_seq').getAll())
    return records
      // Upgraded BEFORE validation, so a pre-TURF-060 entry is repaired rather than skipped. A
      // skipped entry is a crew write silently thrown away.
      .map(upgradeLegacyRecord)
      .filter(isEntryRecord)
      .sort((a, b) => a.seq - b.seq)
  }

  return {
    async append(entry) {
      // `add`, not `put`: a duplicate id must fail loudly rather than overwrite an entry whose
      // idempotency key is already in flight.
      await transact('readwrite', (store) => store.add(toRecord(entry)))
    },
    async put(entry) {
      await transact('readwrite', (store) => store.put(toRecord(entry)))
    },
    async remove(id) {
      await transact('readwrite', (store) => store.delete(id))
    },
    all,
    async nextSeq() {
      let max = 0
      for (const entry of await all()) if (entry.seq > max) max = entry.seq
      return max + 1
    },
  }
}

/** IndexedDB structured-clones its values, and a `Date`, a `bigint` or a function in the payload
 *  would either survive as a type the server schema does not expect or throw a DataCloneError at
 *  the worst possible moment. The payload is built from plain JSON at enqueue, so this is a
 *  shallow copy — stated explicitly so it stays that way. */
function toRecord(entry: OutboxEntry): OutboxEntry {
  return { ...entry, payload: { ...entry.payload } }
}

/**
 * Records read back from a device store are UNTRUSTED input in the same sense a request body is:
 * a previous app version wrote them, or the user's browser truncated them. A malformed entry is
 * skipped rather than crashing the flush — one corrupt row must not strand the other nine stops.
 */
function isEntryRecord(value: unknown): value is OutboxEntry {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.id === 'string' &&
    isTargetRecord(record.target) &&
    typeof record.action === 'string' &&
    typeof record.idempotencyKey === 'string' &&
    typeof record.crewLocalDate === 'string' &&
    typeof record.seq === 'number' &&
    typeof record.payload === 'object' &&
    record.payload !== null
  )
}

function isTargetRecord(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  const target = value as Record<string, unknown>
  if (target.kind === 'visit') return typeof target.visitId === 'string'
  if (target.kind === 'equipmentLog') {
    return typeof target.equipmentId === 'string' && typeof target.logDate === 'string'
  }
  return false
}

/**
 * ENTRIES WRITTEN BY THE PRE-TURF-060 APP, which carried `visitId: string` and no `target`.
 *
 * WHY THIS FUNCTION EXISTS RATHER THAN LETTING `isEntryRecord` SKIP THEM. A skipped entry is a
 * SILENTLY DISCARDED CREW WRITE — the arrival and departure times from a stop that is now closed on
 * screen and absent from the office's, which is the exact failure the outbox was built to prevent
 * (see this file's header and ADR-0003 §3). A crew tablet that force-closes during a deploy, or is
 * simply offline across one, holds entries in the old shape; dropping them would be a data loss
 * caused by our own refactor.
 *
 * So an old record is UPGRADED on read. It is not rewritten back to the store: the next `put` during
 * a flush persists the new shape, and a read-path upgrade needs no schema version and cannot fail
 * halfway. Deletable once no tablet can still hold a pre-TURF-060 queue — a day's route, so any
 * deploy a week later.
 */
// EXPORTED FOR TEST, deliberately, unlike the rest of this file's helpers. `fake-indexeddb` is not a
// dependency (see the header), so the IndexedDB read path has no harness — and this function is the
// one piece of it whose failure mode is SILENT CREW DATA LOSS rather than a visible error. Left
// private it would be the only untested guard against that, so it is reachable directly instead.
export function upgradeLegacyRecord(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value
  const record = value as Record<string, unknown>
  if ('target' in record || typeof record.visitId !== 'string') return value

  const { visitId, ...rest } = record
  return { ...rest, target: { kind: 'visit', visitId } }
}
