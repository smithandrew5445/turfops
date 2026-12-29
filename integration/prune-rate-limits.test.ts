import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'

import { rateLimits } from '@/db/schema/auth'
import { LONGEST_WINDOW_SECONDS, pruneExpiredRateLimits } from '@/db/maintenance/prune-rate-limits'
import {
  createScratchDatabase,
  dropScratchDatabase,
  inDrizzleTransaction,
  type Db,
  type Sql,
} from './harness'

// EXPIRED RATE-LIMIT PRUNING INTEGRATION TESTS (TURF-019).
//
// MOVED FROM src/db/maintenance/prune-rate-limits.test.ts. These verify: prunes rows whose window has
// elapsed, does not prune recent rows, reports the count, and boundary-exactness on the cutoff.
//
// THESE CANNOT BE UNIT TESTS because they assert what Postgres actually deletes under a timestamp
// comparison. A mock cannot tell you whether `lt(rateLimits.lastRequest, cutoffMs)` translates to the
// SQL you think it does, or whether the bigint column is compared correctly. That is the gap TURF-034
// exists to close.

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

describe('pruneExpiredRateLimits', () => {
  it('prunes rows older than the longest window', async () => {
    await inDrizzleTransaction(db, async (tx) => {
      const now = new Date()
      const longAgo = now.getTime() - 2 * LONGEST_WINDOW_SECONDS * 1000

      // Insert an expired row (older than the longest window).
      const expiredKey = `test:prune:${now.getTime()}-expired`
      await tx.insert(rateLimits).values({
        key: expiredKey,
        count: 5,
        lastRequest: longAgo,
      })

      const pruned = await pruneExpiredRateLimits(tx, now)
      expect(pruned).toBeGreaterThanOrEqual(1)

      // The expired row should be gone.
      const remaining = await tx.select().from(rateLimits).where(eq(rateLimits.key, expiredKey))
      expect(remaining).toHaveLength(0)
    })
  })

  it('does not prune rows within the window', async () => {
    await inDrizzleTransaction(db, async (tx) => {
      const now = new Date()
      const thirtySecondsAgo = now.getTime() - 30 * 1000

      // Insert a recent row (within the window).
      const recentKey = `test:prune:${now.getTime()}-recent`
      await tx.insert(rateLimits).values({
        key: recentKey,
        count: 3,
        lastRequest: thirtySecondsAgo,
      })

      await pruneExpiredRateLimits(tx, now)

      // The recent row should still exist.
      const remaining = await tx.select().from(rateLimits).where(eq(rateLimits.key, recentKey))
      expect(remaining).toHaveLength(1)
    })
  })

  it('returns the count of pruned rows', async () => {
    await inDrizzleTransaction(db, async (tx) => {
      const now = new Date()
      const old = now.getTime() - 2 * LONGEST_WINDOW_SECONDS * 1000

      // Insert three expired rows.
      const keys = [
        `test:prune:${now.getTime()}-1`,
        `test:prune:${now.getTime()}-2`,
        `test:prune:${now.getTime()}-3`,
      ]
      for (const key of keys) {
        await tx.insert(rateLimits).values({
          key,
          count: 1,
          lastRequest: old,
        })
      }

      const pruned = await pruneExpiredRateLimits(tx, now)
      expect(pruned).toBeGreaterThanOrEqual(3)
    })
  })

  it('prunes rows at exactly the cutoff boundary', async () => {
    await inDrizzleTransaction(db, async (tx) => {
      const now = new Date()
      const exactlyAtCutoff = now.getTime() - LONGEST_WINDOW_SECONDS * 1000 - 1 // 1ms past the window

      const boundaryKey = `test:prune:${now.getTime()}-boundary`
      await tx.insert(rateLimits).values({
        key: boundaryKey,
        count: 2,
        lastRequest: exactlyAtCutoff,
      })

      const pruned = await pruneExpiredRateLimits(tx, now)
      expect(pruned).toBeGreaterThanOrEqual(1)

      const remaining = await tx.select().from(rateLimits).where(eq(rateLimits.key, boundaryKey))
      expect(remaining).toHaveLength(0)
    })
  })

  it('keeps rows at exactly the window boundary', async () => {
    await inDrizzleTransaction(db, async (tx) => {
      const now = new Date()
      const exactlyAtWindow = now.getTime() - LONGEST_WINDOW_SECONDS * 1000 // Exactly one window ago

      const boundaryKey = `test:prune:${now.getTime()}-at-window`
      await tx.insert(rateLimits).values({
        key: boundaryKey,
        count: 2,
        lastRequest: exactlyAtWindow,
      })

      await pruneExpiredRateLimits(tx, now)

      // The row at exactly the window boundary should NOT be pruned (the comparison is `<`, not `<=`).
      const remaining = await tx.select().from(rateLimits).where(eq(rateLimits.key, boundaryKey))
      expect(remaining).toHaveLength(1)
    })
  })
})
