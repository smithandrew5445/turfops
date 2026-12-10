import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

import { crews } from './crews'

// Auth tables for TURF-011. `sentinel` owns the auth policy; `bedrock` owns this schema and
// the migration.
//
// SHAPE IS OWNED BY BETTER AUTH (ADR-0012). Verified against the installed better-auth@1.7.1
// by executing `getAuthTables({ emailAndPassword: { enabled: true }, rateLimit: { storage:
// 'database' } })` from `@better-auth/core/db`, not from documentation. Re-verified the same way
// against better-auth@1.7.30 on 2026-12-10, which is what migration 0012 follows.
//
// THE ONE RULE THAT MATTERS HERE: the adapter's `checkMissingFields()`
// (node_modules/@better-auth/drizzle-adapter/dist/index.mjs:253) indexes the Drizzle TABLE
// OBJECT, which is keyed by TypeScript PROPERTY name — not by SQL column name. So the
// properties below must stay exactly `token`, `emailVerified`, `updatedAt`,
// `password`, `value`, `lastRequest`, while the SQL columns stay snake_case. Renaming a
// property to something more descriptive throws `BetterAuthError` on the first write.
// Our own extra columns (`role`, `assigned_crew`, `disabled_at`) are declared to the library
// as `additionalFields`; see src/auth for that wiring, which is `conduit`'s.

// The role model is a real enum, never an `is_admin` boolean (CLAUDE.md § Known future
// direction). `customer` exists in the type today and is not issued to anyone until the
// portal phase — the guards reject it (src/lib/auth/roles.ts § ENABLED_ROLES).
export const userRole = pgEnum('user_role', ['office', 'crew', 'customer'])

export const users = pgTable(
  'users',
  {
    // uuid, not text: photos.uploader_user_id is already uuid, and a type mismatch across
    // that FK would be a painful retrofit.
    id: uuid('id').primaryKey().defaultRandom(),

    email: text('email').notNull(),
    name: text('name').notNull(),

    // OAuth avatar URL. Always null here (email+password only); present for the same reason as
    // the OAuth columns on `accounts` — the library's runtime schema check requires it.
    image: text('image'),

    role: userRole('role').notNull(),

    /**
     * THE CREW THIS LOGIN WORKS FOR. TURF-031 promoted it from a free-text string to an FK.
     *
     * This is the column the ticket's worst failure ran through: a crew login resolved its work
     * by string-matching this value against `visits.assigned_crew`, so renaming the crew in one
     * place and not the other gave the crew an EMPTY DAY on a field screen. Both sides now carry
     * `crew_id` and both labels cascade from one row, so the two cannot disagree.
     *
     * `restrict`: a crew is retired, never deleted, and deleting one out from under a login would
     * silently widen or empty that login's scope.
     */
    crewId: uuid('crew_id').references(() => crews.id, {
      onDelete: 'restrict',
      onUpdate: 'cascade',
    }),

    // The label, denormalised and pinned by `users_crew_fk` below. It is what lands on the
    // session row (`sessions.assigned_crew`, denormalised again so authorization needs no
    // per-request join) and what `visitScopeFor` carries — src/lib/auth and src/auth, neither of
    // which this ticket owns. Keeping the column is what keeps those untouched.
    assignedCrew: text('assigned_crew'),

    // Better Auth reads and writes this as a BOOLEAN flag (`emailVerified`, required). It
    // replaced a nullable `email_verified_at` timestamp: keeping both would be two sources of
    // truth for one fact, and the library only ever writes the flag (ADR-0012). If a
    // verification *timestamp* is wanted later it comes back as a separate nullable column
    // that is explicitly not this flag.
    emailVerified: boolean('email_verified').notNull().default(false),

    // Disabling a login must be instant and must not delete the user: uploader_user_id on
    // photo evidence points here, and a seasonal crew member returns next spring.
    disabledAt: timestamp('disabled_at', { withTimezone: true }),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Case-insensitive: "Andrew@x.com" and "andrew@x.com" are one login, and two rows would
    // let a second account shadow the first.
    uniqueIndex('users_email_unique_ci').on(sql`lower(${t.email})`),

    // Serves: select … from users where role = 'crew' and disabled_at is null
    // (the crew picker on visit assignment).
    index('users_role_idx').on(t.role, t.disabledAt),

    // A crew login with no crew string can see no work, so it is a configuration error
    // rather than a quiet empty screen. Enforced in the database because the seed script,
    // a future admin UI, and psql are all writers.
    check(
      'users_crew_has_assigned_crew',
      sql`${t.role} <> 'crew' or (${t.assignedCrew} is not null and length(btrim(${t.assignedCrew})) > 0)`,
    ),

    // Office and customer roles must NOT carry a crew string: it would silently widen a
    // crew-scoped query if a role were ever changed in place.
    check(
      'users_non_crew_has_no_assigned_crew',
      sql`${t.role} = 'crew' or ${t.assignedCrew} is null`,
    ),

    // The composite FK — see the long note on `visits_crew_fk` in visits.ts.
    foreignKey({
      name: 'users_crew_fk',
      columns: [t.crewId, t.assignedCrew],
      foreignColumns: [crews.id, crews.name],
    })
      .onDelete('restrict')
      .onUpdate('cascade'),

    // FK index. Serves: … where crew_id = $1 (which logins belong to a crew — the office's
    // "who can sign in as Crew A" view, and the retire-a-crew safety check).
    index('users_crew_idx').on(t.crewId).where(sql`${t.crewId} is not null`),

    // MATCH SIMPLE skips a composite FK when either column is null, so both or neither — the
    // same guard as on visits. Paired with the two role checks above, this is what makes
    // "a crew login always resolves to a real crews row" true in the database rather than in
    // `visitScopeFor`.
    check(
      'users_crew_id_and_label_together',
      sql`(${t.crewId} is null) = (${t.assignedCrew} is null)`,
    ),

    check('users_email_not_blank', sql`length(btrim(${t.email})) > 0`),
  ],
)

// Password hashes and OAuth tokens live here, never on `users`. Keeping them on a separate
// table means a query that selects a user for display cannot accidentally serialize a
// credential into a Server Component payload.
export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade', onUpdate: 'cascade' }),

    // NO `issuer` COLUMN, and there was one. better-auth 1.7.0–1.7.2 required `account.issuer`
    // ('local:credential' for email+password) plus a unique index on (issuer, accountId); this
    // table was built against 1.7.1 (ADR-0012). 1.7.3 dropped the requirement and went back to
    // matching on (providerId, accountId), and from 1.7.x its runtime schema check refuses every
    // sign-in while a NOT NULL column it never writes is present. Migration 0012 drops it.

    // 'credential' for email+password; an OAuth provider id later.
    providerId: text('provider_id').notNull(),
    accountId: text('account_id').notNull(),

    // Scrypt hash (Better Auth's own KDF). Null for OAuth accounts. The property MUST be
    // `password`, not `passwordHash` — `findCredentialAccount` reads it by that name. The name
    // is worse than what it holds and we keep it anyway; see ADR-0012.
    password: text('password'),

    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),

    // OAuth-only, and this app is email+password only — always null. Present because the
    // library's runtime schema check (better-auth ≥1.7.x) refuses to start a sign-in against a
    // table missing any column it might write. Nullable, so they cost nothing.
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    idToken: text('id_token'),
    scope: text('scope'),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Sign-in finds the credential account by providerId + accountId (better-auth ≥1.7.3), so
    // this is the read path, and unique because one provider identity is one account. It
    // replaces the 1.7.0–1.7.2 (issuer, account_id) index; scoping by provider still lets two
    // providers reuse an account_id.
    uniqueIndex('accounts_provider_account_unique').on(t.providerId, t.accountId),
    index('accounts_user_idx').on(t.userId),
  ],
)

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade', onUpdate: 'cascade' }),

    // The RAW session token, not a hash of it. Better Auth finds sessions by equality on this
    // column and there is no hook on the read path, so hashing is not implementable without
    // forking the adapter. It is also unnecessary: the cookie carries an HMAC over
    // AUTH_SECRET and is rejected before any DB lookup, so a token lifted from a database dump
    // cannot be turned into a usable cookie. Full threat model in ADR-0012; recorded in
    // docs/security-baseline.md § 3 so "why is this plaintext" has an answer.
    token: text('token').notNull(),

    // Denormalised from users.role so authorization needs no per-request DB join
    // (TURF-011: "session includes role; no per-request DB lookup required"). The cost is
    // that a role change must revoke sessions — see revokeSessionsForUser().
    role: userRole('role').notNull(),
    assignedCrew: text('assigned_crew'),

    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),

    // Recorded for incident review, not for tracking. A crew tablet logging in from an
    // unexpected address is the signal we would want after the fact.
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),

    // Required by the library, and unlike createdAt it has NO library-side default
    // (`defaultValue: false` in the ground truth) — the library always sends a value. The DB
    // default exists to keep a hand-written INSERT and the seed script honest. Nothing in our
    // own code reads this column.
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Better Auth looks sessions up by exact token on every authenticated request, so this is
    // the hot read path.
    uniqueIndex('sessions_token_unique').on(t.token),

    // Serves: select … from sessions where user_id = $1 (revoke-all on role change).
    index('sessions_user_idx').on(t.userId),

    // Serves the expired-session sweep.
    index('sessions_expires_idx').on(t.expiresAt),
  ],
)

// Email verification, password-reset and OAuth-state rows. Short-lived; the library DELETES
// them when consumed rather than marking them, and sweeps expired rows on every lookup.
//
// THE SECRET IS IN `identifier`, NOT IN `value`. For password reset the library writes
// `identifier: 'reset-password:' + token` and `value: user.id`
// (better-auth/dist/api/routes/password.mjs:75-78). The old schema had this backwards: it
// hashed `value` (a user id, not a secret) and put a UNIQUE index on it, which would have
// made a user's second concurrent verification fail. Hashing now happens on the identifier,
// natively, via `verification.storeIdentifier: 'hashed'` in the Better Auth config. See
// ADR-0012.
export const verifications = pgTable(
  'verifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    identifier: text('identifier').notNull(),

    // Holds the user id for reset/verify flows and a JSON blob for OAuth state. Property must
    // be `value`. Deliberately NOT unique — see the index note below.
    value: text('value').notNull(),

    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // NOT unique, deliberately, and this is a considered departure from ADR-0012, which
    // specified UNIQUE on `identifier`. The ADR's stated premise was that the library "expects
    // at most one row" per identifier. The library does not: `findVerificationValue` queries
    // with `sortBy: { field: 'createdAt', direction: 'desc' }, limit: 1`
    // (better-auth/dist/db/internal-adapter.mjs:747-751), which is precisely the shape you
    // write when duplicates are possible and the newest wins. Nor does the library depend on
    // the constraint for atomicity: `reserveVerificationValue` races on the PRIMARY KEY by
    // deriving a deterministic `id`, not on `identifier`.
    //
    // A UNIQUE index here would therefore add a failure mode without adding a guarantee: any
    // flow with a DETERMINISTIC identifier — `toOTPIdentifier(type, email)` in the email-OTP
    // plugin, `2fa-otp-<key>` in two-factor — throws a constraint violation the second time a
    // user asks for a resend. We use none of those plugins today, which is exactly why this is
    // worth foreclosing now rather than discovering on the day one is enabled.
    //
    // Serves the `where identifier = $1` lookup and, on its second column, the
    // `delete … where expires_at < now()` sweep the library runs on every lookup.
    index('verifications_identifier_idx').on(t.identifier, t.expiresAt),
  ],
)

// Better Auth's own rate-limit counters, with `rateLimit.storage: 'database'`. The library's
// default is in-memory, which on serverless means a per-instance counter that dies with the
// instance — under the concurrency that credential stuffing creates, close to no counter at
// all. One small table buys a real one. Its model name is `rateLimit`, so the adapter's schema
// map must key it as `rateLimit`, not `rate_limits`.
export const rateLimits = pgTable('rate_limits', {
  // The library declares this unique and only ever looks up by it, so it is the natural
  // primary key: no surrogate id, and no second index to keep in step.
  key: text('key').primaryKey(),

  count: integer('count').notNull(),

  // BIGINT, not integer. The library declares `bigint: true` and stores `Date.now()` epoch
  // MILLISECONDS, which passed int4's 2147483647 ceiling in 1970. `mode: 'number'` because the
  // library sends and compares a JS number; epoch millis stay exact in a float64 until the
  // year 287396, so this is safe here in a way it would not be for a generic bigint column.
  lastRequest: bigint('last_request', { mode: 'number' }).notNull(),
})
