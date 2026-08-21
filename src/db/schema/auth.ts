import { sql } from 'drizzle-orm'
import { check, index, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

// Auth tables for TURF-011. `sentinel` owns the auth policy; `bedrock` owns the rest of
// src/db/schema. This file was created because src/db/schema/auth.ts did not exist —
// bedrock still needs to add `export * from './auth'` to schema/index.ts and generate the
// migration, which is deliberately NOT done here to avoid colliding with concurrent work.
//
// Shape follows Better Auth's core model (user / session / account / verification) so that
// wiring the real library later is configuration, not a migration. See
// src/auth/README.md for what is stubbed today.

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

    role: userRole('role').notNull(),

    // Links a crew login to the crew string on visits.assigned_crew. This is what makes
    // "today's assigned work only" a WHERE clause rather than a UI decision. Nullable
    // because office users have no crew; a crew user without it can read NOTHING, which is
    // the correct direction to fail (see visitScopeFor).
    assignedCrew: text('assigned_crew'),

    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),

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

    // 'credential' for email+password; an OAuth provider id later.
    providerId: text('provider_id').notNull(),
    accountId: text('account_id').notNull(),

    // Argon2id/scrypt hash. Null for OAuth accounts.
    passwordHash: text('password_hash'),

    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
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

    // SHA-256 of the cookie token, not the token itself. A leaked database dump then does
    // not hand the attacker a set of live sessions.
    tokenHash: text('token_hash').notNull(),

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
  },
  (t) => [
    uniqueIndex('sessions_token_hash_unique').on(t.tokenHash),

    // Serves: select … from sessions where user_id = $1 (revoke-all on role change).
    index('sessions_user_idx').on(t.userId),

    // Serves the expired-session sweep.
    index('sessions_expires_idx').on(t.expiresAt),
  ],
)

// Email verification and password-reset tokens. Single-use and short-lived; stored hashed
// for the same reason as session tokens.
export const verifications = pgTable(
  'verifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    identifier: text('identifier').notNull(),
    valueHash: text('value_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('verifications_value_hash_unique').on(t.valueHash),
    index('verifications_identifier_idx').on(t.identifier, t.expiresAt),
  ],
)
