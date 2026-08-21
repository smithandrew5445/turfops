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

function getSql() {
  if (!globalForDb.sql) {
    globalForDb.sql = postgres(requireDatabaseUrl(), {
      max: process.env.NODE_ENV === 'production' ? 10 : 1,
    })
  }
  return globalForDb.sql
}

// The schema is passed so relational queries (`db.query.visits.findMany`) work; without it
// only the SQL-builder API is available.
export const db = drizzle(getSql(), { schema })
