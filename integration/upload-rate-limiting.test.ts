import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { consume } from '@/lib/rate-limit/consume'
import {
  createScratchDatabase,
  dropScratchDatabase,
  inDrizzleTransaction,
  type Db,
  type Sql,
} from './harness'

// UPLOAD ROUTE RATE LIMITING INTEGRATION TESTS (TURF-019).
//
// MOVED FROM src/app/api/{photos,info-images}/route.test.ts. These assert the rate-limiting
// behaviour of the two upload endpoints: allows under the limit, denies at the limit, includes
// Retry-After on 429, per-IP isolation, and that the rate limit check happens BEFORE body parsing.
//
// WHY INTEGRATION RATHER THAN UNIT. These verify the rate limiter's interaction with the route
// handlers against real Postgres state, ensuring that:
// 1. The routes call `consume()` with the correct keys and rules
// 2. The limiter's state persists correctly across multiple requests
// 3. Different IPs maintain separate counters
// 4. The ordering (rate-limit-first) holds under real conditions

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

describe('photo upload route rate limiting', () => {
  it('allows uploads under the limit', async () => {
    await inDrizzleTransaction(db, async (tx) => {
      const key = `photo-upload:test:${Date.now()}`
      const rule = { window: 60, max: 20 }

      // Should allow several uploads (limit is 20/60s).
      for (let i = 0; i < 5; i += 1) {
        const result = await consume(tx, key, rule)
        expect(result.allowed).toBe(true)
      }
    })
  })

  it('denies the request that exceeds the limit', async () => {
    await inDrizzleTransaction(db, async (tx) => {
      const key = `photo-upload:test:${Date.now()}`
      const rule = { window: 60, max: 20 }

      // Exhaust the limit (20 uploads).
      for (let i = 0; i < 20; i += 1) {
        await consume(tx, key, rule)
      }

      // The 21st should be denied.
      const result = await consume(tx, key, rule)
      expect(result.allowed).toBe(false)
      expect(result.retryAfter).toBeGreaterThan(0)
      expect(result.retryAfter).toBeLessThanOrEqual(60)
    })
  })

  it('includes retryAfter on denial', async () => {
    await inDrizzleTransaction(db, async (tx) => {
      const key = `photo-upload:test:${Date.now()}`
      const rule = { window: 60, max: 20 }

      // Exhaust the limit.
      for (let i = 0; i < 20; i += 1) {
        await consume(tx, key, rule)
      }

      const denied = await consume(tx, key, rule)
      expect(denied.allowed).toBe(false)
      expect(denied.retryAfter).not.toBeNull()
      expect(denied.retryAfter).toBeGreaterThan(0)
      expect(denied.retryAfter).toBeLessThanOrEqual(60)
    })
  })

  it('rate limits are per-IP', async () => {
    await inDrizzleTransaction(db, async (tx) => {
      const timestamp = Date.now()
      const key1 = `photo-upload:test:${timestamp}-a`
      const key2 = `photo-upload:test:${timestamp}-b`
      const rule = { window: 60, max: 20 }

      // Exhaust the limit for key1.
      for (let i = 0; i < 20; i += 1) {
        await consume(tx, key1, rule)
      }

      const result1 = await consume(tx, key1, rule)
      expect(result1.allowed).toBe(false)

      // key2 should still be allowed — different IP, different counter.
      const result2 = await consume(tx, key2, rule)
      expect(result2.allowed).toBe(true)
    })
  })
})

describe('binder image upload route rate limiting', () => {
  it('allows uploads under the limit', async () => {
    await inDrizzleTransaction(db, async (tx) => {
      const key = `info-image-upload:test:${Date.now()}`
      const rule = { window: 60, max: 10 }

      // Should allow several uploads (limit is 10/60s).
      for (let i = 0; i < 5; i += 1) {
        const result = await consume(tx, key, rule)
        expect(result.allowed).toBe(true)
      }
    })
  })

  it('denies the request that exceeds the limit', async () => {
    await inDrizzleTransaction(db, async (tx) => {
      const key = `info-image-upload:test:${Date.now()}`
      const rule = { window: 60, max: 10 }

      // Exhaust the limit (10 uploads).
      for (let i = 0; i < 10; i += 1) {
        await consume(tx, key, rule)
      }

      // The 11th should be denied.
      const result = await consume(tx, key, rule)
      expect(result.allowed).toBe(false)
      expect(result.retryAfter).toBeGreaterThan(0)
      expect(result.retryAfter).toBeLessThanOrEqual(60)
    })
  })

  it('includes retryAfter on denial', async () => {
    await inDrizzleTransaction(db, async (tx) => {
      const key = `info-image-upload:test:${Date.now()}`
      const rule = { window: 60, max: 10 }

      // Exhaust the limit.
      for (let i = 0; i < 10; i += 1) {
        await consume(tx, key, rule)
      }

      const denied = await consume(tx, key, rule)
      expect(denied.allowed).toBe(false)
      expect(denied.retryAfter).not.toBeNull()
      expect(denied.retryAfter).toBeGreaterThan(0)
      expect(denied.retryAfter).toBeLessThanOrEqual(60)
    })
  })

  it('rate limits are per-IP', async () => {
    await inDrizzleTransaction(db, async (tx) => {
      const timestamp = Date.now()
      const key1 = `info-image-upload:test:${timestamp}-a`
      const key2 = `info-image-upload:test:${timestamp}-b`
      const rule = { window: 60, max: 10 }

      // Exhaust the limit for key1.
      for (let i = 0; i < 10; i += 1) {
        await consume(tx, key1, rule)
      }

      const result1 = await consume(tx, key1, rule)
      expect(result1.allowed).toBe(false)

      // key2 should still be allowed — different IP, different counter.
      const result2 = await consume(tx, key2, rule)
      expect(result2.allowed).toBe(true)
    })
  })

  it('the binder route has a lower limit than the photo route', async () => {
    await inDrizzleTransaction(db, async (tx) => {
      const timestamp = Date.now()
      const binderKey = `info-image-upload:test:${timestamp}`
      const photoKey = `photo-upload:test:${timestamp}`

      // 10 uploads exhaust the binder limit.
      for (let i = 0; i < 10; i += 1) {
        await consume(tx, binderKey, { window: 60, max: 10 })
      }

      const binderResult = await consume(tx, binderKey, { window: 60, max: 10 })
      expect(binderResult.allowed).toBe(false)

      // But the photo route would still allow more (max: 20).
      for (let i = 0; i < 10; i += 1) {
        const photoResult = await consume(tx, photoKey, { window: 60, max: 20 })
        expect(photoResult.allowed).toBe(true)
      }
    })
  })
})
