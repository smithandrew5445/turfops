// The database client must be importable WITHOUT a connection string.
//
// Next imports every page module during build data collection. When `db` was constructed at
// module scope, any page whose import graph reached this file made `npm run build` require a
// live DATABASE_URL — and the Dockerfile builds without one deliberately, because a build that
// needs production credentials cannot be reproduced in CI or on a laptop.
//
// These tests pin that behaviour so the regression cannot come back silently.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ORIGINAL_URL = process.env.DATABASE_URL

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  if (ORIGINAL_URL === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = ORIGINAL_URL
})

describe('import-time behaviour', () => {
  it('imports cleanly with no DATABASE_URL set', async () => {
    delete process.env.DATABASE_URL
    // This is the exact failure mode: `export const db = drizzle(getSql(), ...)` throws here.
    await expect(import('./client')).resolves.toBeDefined()
  })

  it('exposes db as an object without having connected', async () => {
    delete process.env.DATABASE_URL
    const { db } = await import('./client')
    expect(db).toBeDefined()
    expect(typeof db).toBe('object')
  })
})

describe('first-use behaviour', () => {
  it('throws a directive error when a query is attempted with no DATABASE_URL', async () => {
    delete process.env.DATABASE_URL
    const { db } = await import('./client')
    // Deferred, not silenced: touching the client is what surfaces the misconfiguration, and
    // the message says what to do about it rather than failing obscurely inside the driver.
    expect(() => db.select()).toThrow(/DATABASE_URL is not set/)
  })

  it('builds a working query builder once a URL is present', async () => {
    process.env.DATABASE_URL = 'postgres://probe@127.0.0.1:1/probe'
    const { db } = await import('./client')
    // No connection is opened by building a statement — postgres-js connects lazily on
    // execution, so this asserts wiring without needing a live server.
    expect(typeof db.select).toBe('function')
    expect(db.query).toBeDefined()
  })

  it('exposes the schema so relational queries are available', async () => {
    process.env.DATABASE_URL = 'postgres://probe@127.0.0.1:1/probe'
    const { db } = await import('./client')
    // Without `{ schema }` passed to drizzle, db.query is empty and every relational read
    // silently has to be rewritten as a manual join.
    expect(db.query.visits).toBeDefined()
    expect(db.query.properties).toBeDefined()
    expect(db.query.customers).toBeDefined()
  })
})
