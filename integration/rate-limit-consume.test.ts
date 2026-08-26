import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { consume } from '@/lib/rate-limit/consume'
import {
  createScratchDatabase,
  dropScratchDatabase,
  inDrizzleTransaction,
  type Db,
  type Sql,
} from './harness'

// RATE LIMIT CONSUME INTEGRATION TESTS (TURF-019).
//
// MOVED FROM src/db/maintenance/rate-limit-consume.test.ts. These tests assert the atomic
// increment-and-check SQL against a real Postgres database, verifying: allows under the limit,
// denies at the limit, resets after the window, and computes `retryAfter` correctly.
//
// THESE CANNOT BE UNIT TESTS. The `consume()` primitive is ONE STATEMENT with conflict resolution,
// locking, and a conditional update — mocking any part of that means not testing what the code does
// under concurrent load, which is the entire point of using `INSERT ... ON CONFLICT DO UPDATE WHERE`
// instead of a read-then-write.

let sql: Sql
let db: Db

beforeAll(async () => {
  const created = await createScratchDatabase()
  sql = created.sql
  db = created.db
})

afterAll(async () => {
  if (sql !== undefined) await dropScratchDatabase(sql)
})

describe('consume', () => {
  it('allows requests under the limit', async () => {
    await inDrizzleTransaction(db, async (tx) => {
      const key = `test:${Date.now()}:under-limit`
      const rule = { window: 10, max: 3 }

      const first = await consume(tx, key, rule)
      expect(first.allowed).toBe(true)
      expect(first.retryAfter).toBeNull()

      const second = await consume(tx, key, rule)
      expect(second.allowed).toBe(true)
      expect(second.retryAfter).toBeNull()

      const third = await consume(tx, key, rule)
      expect(third.allowed).toBe(true)
      expect(third.retryAfter).toBeNull()
    })
  })

  it('denies the request that exceeds the limit', async () => {
    await inDrizzleTransaction(db, async (tx) => {
      const key = `test:${Date.now()}:at-limit`
      const rule = { window: 10, max: 2 }

      await consume(tx, key, rule)
      await consume(tx, key, rule)

      // Third request should be denied.
      const third = await consume(tx, key, rule)
      expect(third.allowed).toBe(false)
      expect(third.retryAfter).toBeGreaterThan(0)
      expect(third.retryAfter).toBeLessThanOrEqual(10)
    })
  })

  it('continues denying while the window has not elapsed', async () => {
    await inDrizzleTransaction(db, async (tx) => {
      const key = `test:${Date.now()}:stays-denied`
      const rule = { window: 10, max: 1 }

      await consume(tx, key, rule)

      // Second through fifth should all be denied.
      for (let i = 0; i < 4; i += 1) {
        const result = await consume(tx, key, rule)
        expect(result.allowed).toBe(false)
        expect(result.retryAfter).toBeGreaterThan(0)
      }
    })
  })

  it('resets the counter after the window elapses', async () => {
    // NO TRANSACTION WRAPPER for this one: we need the rows to persist across the sleep boundary,
    // and `inDrizzleTransaction` rolls back unconditionally at the end. This is the only test in
    // the integration suite that writes real rows and does not clean them up — but the keys are
    // timestamped and prefix-namespaced, so they are obviously test debris and do not collide with
    // anything real.
    const key = `test:${Date.now()}:window-elapsed`
    const rule = { window: 1, max: 2 } // 1 second window for speed

    await consume(db, key, rule)
    await consume(db, key, rule)

    // Third is denied.
    const third = await consume(db, key, rule)
    expect(third.allowed).toBe(false)

    // Wait for the window to elapse.
    await new Promise((resolve) => {
      setTimeout(resolve, 1100)
    })

    // Now allowed again — the window has elapsed.
    const afterWindow = await consume(db, key, rule)
    expect(afterWindow.allowed).toBe(true)
  })

  it('computes retryAfter correctly', async () => {
    // NO TRANSACTION WRAPPER, same reason as the window-elapsed test: we need the row to persist
    // across the sleep, and a rollback would erase it.
    const key = `test:${Date.now()}:retry-after`
    const rule = { window: 10, max: 1 }

    await consume(db, key, rule)

    const denied = await consume(db, key, rule)
    expect(denied.allowed).toBe(false)
    expect(denied.retryAfter).toBeGreaterThanOrEqual(1)
    expect(denied.retryAfter).toBeLessThanOrEqual(10)

    // retryAfter should decrease on subsequent calls within the window.
    await new Promise((resolve) => {
      setTimeout(resolve, 2000)
    })
    const deniedLater = await consume(db, key, rule)
    expect(deniedLater.allowed).toBe(false)
    expect(deniedLater.retryAfter).toBeLessThan(denied.retryAfter!)
  })

  it('never returns zero or negative retryAfter', async () => {
    const key = `test:${Date.now()}:no-zero-retry`
    const rule = { window: 5, max: 1 }

    await consume(db, key, rule)

    // Wait close to the end of the window (but with enough buffer to avoid timing flakes).
    await new Promise((resolve) => {
      setTimeout(resolve, 4500)
    })

    const denied = await consume(db, key, rule)
    expect(denied.allowed).toBe(false)
    // Even near the end of the window, retryAfter must be at least 1.
    expect(denied.retryAfter).toBeGreaterThanOrEqual(1)
  })

  it('two different keys do not share a counter', async () => {
    await inDrizzleTransaction(db, async (tx) => {
      const timestamp = Date.now()
      const key1 = `test:${timestamp}:isolated-a`
      const key2 = `test:${timestamp}:isolated-b`
      const rule = { window: 10, max: 1 }

      // Exhaust key1.
      await consume(tx, key1, rule)
      const key1Denied = await consume(tx, key1, rule)
      expect(key1Denied.allowed).toBe(false)

      // key2 should still be allowed — the counts are per-key.
      const key2Result = await consume(tx, key2, rule)
      expect(key2Result.allowed).toBe(true)
    })
  })
})
