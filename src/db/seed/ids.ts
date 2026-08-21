import { createHash } from 'node:crypto'

// IDEMPOTENCY STRATEGY: DETERMINISTIC UUIDs, NOT NATURAL-KEY UPSERTS.
//
// Every seeded row's primary key is a UUIDv5 derived from a stable natural key ("customer:
// marge-hollen"), so re-running the seed produces byte-identical ids and every write is an
// `insert … on conflict (id) do update`.
//
// Why not natural-key upserts? Most of these tables deliberately have no natural unique key
// to conflict on. `visits` has no unique constraint on (property, date, service_type) — and
// that is correct, because `duplicate` is a real cancel reason, so two visits on one date are
// legal (see visits.ts). A natural-key upsert would therefore need a unique index that exists
// only to serve the seed script, which is exactly the "schema change that serves one screen"
// bedrock is supposed to refuse. Deriving the id instead keeps the idempotency entirely in
// this script and costs the schema nothing.
//
// A second benefit: ids are stable across machines, so an e2e test or a wireframe can hardcode
// a seeded property id and still pass after a re-seed.

// Fixed namespace. Changing this value orphans every previously seeded row (they become
// unreachable rather than updated), so it is a constant and never derived from anything.
const SEED_NAMESPACE = 'f0c8b3a4-6d2e-4c19-9a5b-1e7d84c0b2f3'

function namespaceBytes(): Buffer {
  return Buffer.from(SEED_NAMESPACE.replace(/-/g, ''), 'hex')
}

/**
 * RFC 4122 UUIDv5 (SHA-1, name-based) for a seeded row.
 *
 * `kind` is the table ("customer", "visit"), `key` the natural key within it. The two are
 * joined so that a customer and a property sharing a slug still get different ids.
 */
export function seedId(kind: string, key: string): string {
  const hash = createHash('sha1').update(namespaceBytes()).update(`${kind}:${key}`, 'utf8').digest()

  const bytes = Buffer.from(hash.subarray(0, 16))
  // Version 5 in the high nibble of octet 6, RFC 4122 variant in the top bits of octet 8.
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80

  const hex = bytes.toString('hex')
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-')
}
