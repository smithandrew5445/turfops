import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import * as schema from './schema'

// PORTABILITY BUDGET rule 1: a standard Postgres connection string and standard SQL through
// Drizzle. No vendor-proprietary driver, no platform query layer — this connects identically
// to a free tier, a $5/mo VPS, and a laptop. Changing hosts is changing DATABASE_URL.

function requireDatabaseUrl(): string {
  const url = process.env.DATABASE_URL
  if (!url) {
    // Fail loudly at first use rather than returning a client that throws obscurely later.
    throw new Error('DATABASE_URL is not set. Copy .env.example to .env and fill it in.')
  }
  return url
}

// Next.js hot-reloads modules in dev, which would otherwise open a new pool per reload and
// exhaust connections on a small free-tier instance.
const globalForDb = globalThis as unknown as { sql?: ReturnType<typeof postgres> }

// A ONE-CONNECTION POOL OUTSIDE PRODUCTION, AND THAT HAS A SHARP EDGE.
//
// INSIDE `db.transaction(async (tx) => ...)` YOU MUST USE `tx`, NEVER THE MODULE-LEVEL `db`.
// The transaction holds the only connection, so a nested `db` call queues behind a connection
// that will not be released until the transaction it is blocking completes. That is a deadlock,
// and it presents as a **silent hang** — no error, no timeout, no log. `bedrock` lost time to
// exactly this while writing the seed.
//
//   await db.transaction(async (tx) => {
//     await tx.insert(visits).values(v)     // correct
//     await db.insert(photos).values(p)     // DEADLOCK — hangs forever
//   })
//
// The single connection is deliberate: Next.js hot-reloads modules in dev, and a pool per
// reload exhausts a small free-tier instance's connection limit. Production gets 10.
function getSql() {
  if (!globalForDb.sql) {
    globalForDb.sql = postgres(requireDatabaseUrl(), {
      max: process.env.NODE_ENV === 'production' ? 10 : 1,
    })
  }
  return globalForDb.sql
}

type Database = ReturnType<typeof drizzle<typeof schema>>

let instance: Database | undefined

/**
 * The schema is passed so relational queries (`db.query.visits.findMany`) work; without it
 * only the SQL-builder API is available.
 */
function getDb(): Database {
  instance ??= drizzle(getSql(), { schema })
  return instance
}

/**
 * LAZY BY NECESSITY, not by preference.
 *
 * `export const db = drizzle(getSql(), { schema })` reads DATABASE_URL at MODULE LOAD. Next
 * imports every page module during build data collection, so any page whose import graph
 * reaches this file made `npm run build` require a live database URL — and the Dockerfile
 * builds without one on purpose (a build that needs production credentials is a build you
 * cannot reproduce in CI or on a laptop).
 *
 * The proxy defers connecting until the first property access, i.e. the first actual query.
 * Importing this module now costs nothing, so a Server Component that authorizes and returns
 * early never opens a connection at all.
 */
export const db: Database = new Proxy({} as Database, {
  get(_target, property, receiver) {
    return Reflect.get(getDb(), property, receiver)
  },
  has(_target, property) {
    return Reflect.has(getDb(), property)
  },
})
