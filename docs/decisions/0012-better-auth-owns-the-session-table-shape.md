# ADR-0012: Better Auth owns the auth table shape; session tokens stored raw, verification identifiers hashed

Date: 2026-08-21
Status: Accepted

## Context

`src/db/schema/auth.ts` was written before `better-auth` was installed, from a reading of
Better Auth's documented core model. `drizzle/0000_slice1_core_schema.sql` then created those
four tables. When `conduit` came to wire TURF-011 it stopped: the installed library's expected
schema does not match what we built.

Ground truth, obtained by executing `getAuthTables({ emailAndPassword: { enabled: true } })`
from `@better-auth/core/db` against the installed `better-auth@1.7.1`:

| model | required fields |
|---|---|
| `user` | `name`, `email`, `emailVerified` (**boolean**), `createdAt`, `updatedAt` |
| `session` | `expiresAt`, `token` (**string**), `createdAt`, `updatedAt`, `userId` |
| `account` | `issuer`, `accountId`, `providerId`, `userId`, `createdAt`, `updatedAt` |
| `verification` | `identifier`, `value`, `expiresAt`, `createdAt`, `updatedAt` |

These are hard failures, not warnings. `checkMissingFields()` in
`node_modules/@better-auth/drizzle-adapter/dist/index.mjs:253` iterates the values being
written and throws `BetterAuthError` for any field absent from the Drizzle table object. It
runs on every `create` (line 301). The first sign-in attempt would throw.

### The real question: our session token hashing

`src/db/schema/auth.ts:114` stores `token_hash`, justified as "SHA-256 of the cookie token,
not the token itself. A leaked database dump then does not hand the attacker a set of live
sessions." Better Auth stores the **raw** token and finds sessions by equality on it. The two
models are incompatible; one has to give.

The threat model, stated properly.

**Attacker A — database only.** A leaked backup, a snapshot on an old host, a misconfigured
read replica, SQL injection reading `sessions`, or a support person with psql. This is the
attacker our hashing was designed for.

Better Auth already defeats attacker A by a different mechanism. It does not put the raw
token in the cookie: `node_modules/better-auth/dist/cookies/index.mjs:172` calls
`ctx.setSignedCookie(sessionToken.name, session.session.token, ctx.context.secret, ...)`,
HMAC-signing with `AUTH_SECRET`. The server rejects a cookie whose signature does not verify
*before* any database lookup. So a raw token lifted from a dump cannot be turned into a
usable cookie without `AUTH_SECRET`, which lives in the environment and not in the database.

Against attacker A, our hashing and the library's cookie signature defend the same thing.
Hashing adds nothing here.

**Attacker B — database *and* `AUTH_SECRET`.** Full host compromise, a `.env` committed by
accident, a leaked CI environment, a compromised deploy dashboard.

This is where the tempting defence-in-depth argument lives, and it does not survive contact.
An attacker with `AUTH_SECRET` can **mint** a signed cookie for any token value. They do not
need to steal a live session: they can forge one, or simply insert a row. Hashing the stored
token means they must write their own row rather than replay an existing one — a difference of
one SQL statement. And an attacker with `AUTH_SECRET` plus the database already holds every
address, gate code, and payment record, which is the asset we actually care about. Protecting
session tokens at that point is protecting the doorknob of an open door.

So hashing `sessions.token` defends a threat that is either already covered (A) or already
lost (B). **We drop it.** This is not the convenient answer chosen for convenience; it is
where the two attackers land once the cookie signing is accounted for.

`sentinel` chose defence-in-depth earlier today for the crew money tripwire. That is not a
precedent here and consistency is not an argument. The money tripwire guards against *our own
future bug* — a refactor flattening a conditional column spread — which is a live, likely,
recurring risk. Session token hashing guards against an attacker who by construction either
cannot use the token or does not need it. Different threat, different answer.

### What hashing we keep, and where it actually pays

Two findings from reading the library changed the shape of this decision.

**1. `verifications.value` does not hold the secret. Our hashing was on the wrong column.**

`node_modules/better-auth/dist/api/routes/password.mjs:75-78` generates
`verificationToken = generateId(24)` and stores:

```js
value: user.user.id,
identifier: `reset-password:${verificationToken}`,
```

The password-reset secret is embedded in **`identifier`**. `value` holds the **user id** —
not a secret at all. Lookup is `findVerificationValue('reset-password:' + token)` (line 126),
an equality match on `identifier`.

Our `verifications.value_hash` therefore hashed a user id, and
`verifications_value_hash_unique` put a **unique index on a per-user value**. A user
requesting a password reset twice — or requesting a reset while an email verification is
pending — would collide and the second insert would fail. That is a functional bug in
addition to a security misconception, and it is caught here only because the shape mismatch
forced a re-read.

**2. Better Auth supports hashing the verification identifier natively.**

`verification.storeIdentifier: 'hashed'` (typed at
`@better-auth/core/dist/types/init-options.d.mts:1179`, default `'plain'`) routes every
identifier through `defaultKeyHasher` —
SHA-256 then base64url — in `node_modules/better-auth/dist/db/verification-token-storage.mjs:4-13`.
Because writes and reads both pass through `processIdentifier`, the lookup still works.

This is the hashing worth having. A password-reset token is a **credential that grants account
takeover on a single HTTP request**, and unlike a session token it is *not* protected by a
cookie signature — it arrives as a plain URL path segment
(`/reset-password/:token`). Attacker A, holding only a database dump with an unexpired reset
row, can walk straight into an account. Hashing the identifier closes that, and it costs one
config line.

So we do not abandon hashing. We move it from where it was decorative to where it is
load-bearing, and we get it from the library rather than fighting the library for it.

### Rate limiting

`getDefaultSpecialRules()` in `node_modules/better-auth/dist/api/rate-limiter/index.mjs:302-317`
already ships sensible limits: 3 requests per 10s on `/sign-in`, `/sign-up`,
`/change-password`, `/change-email`; 3 per 60s on `/request-password-reset` and
`/send-verification-email`. Rate limiting is enabled in production by default.

The default `storage` is `'memory'`. On Vercel, per-lambda memory is per-instance and dies
with the instance, so a memory counter is close to no counter at all under concurrency —
exactly the condition credential stuffing creates.

## Decision

**1. Better Auth owns the shape of the four auth tables.** Where the library requires a
column, we provide it with the library's name and type. Our additions live alongside as
`additionalFields`, not as replacements.

**2. `sessions.token` stores the raw token.** Hashing is dropped, for the threat-model reasons
above. The cookie signature is the control.

**3. `verification.storeIdentifier: 'hashed'` is set in the Better Auth config.** This is the
replacement for the hashing we are giving up, and it protects a strictly more dangerous
credential than the one it replaces.

**4. `sessions.role` and `sessions.assigned_crew` survive as NOT NULL** (`role`) and nullable
(`assigned_crew`), declared to Better Auth as `session.additionalFields` with `input: false`
and populated by `databaseHooks.session.create.before`. The NOT NULL is what makes "a user
with no role must not become an office user" a database guarantee rather than an application
convention, and it is retained deliberately.

**5. The rate-limit table ships in the same migration**, with `rateLimit.storage: 'database'`.

**6. Drizzle property names must equal Better Auth's field names.** `checkMissingFields()`
indexes the Drizzle *table object*, which is keyed by TypeScript property name — not by SQL
column name. So the property must be `token`, `emailVerified`, `issuer`, `updatedAt`,
`lastRequest`; the underlying SQL column may stay `snake_case`. This distinction is the whole
compatibility surface and is easy to get wrong in both directions.

### The exact column changes

Specified for `bedrock`, who owns `src/db/schema/**` and the migration. `sentinel` did not
touch either.

**`users`**
- ADD `email_verified boolean NOT NULL DEFAULT false` — Drizzle property `emailVerified`.
- DROP `email_verified_at`. Retaining both invites the two disagreeing. If a verification
  *timestamp* is wanted later it returns as a separate nullable column that is not the flag
  Better Auth reads.
- `image text` is optional in the library and we do not want user avatars. Omit it. (Optional
  fields are never passed to `checkMissingFields`, so omitting them is safe; required ones are
  not.)
- Unchanged: `id`, `email`, `name`, `role`, `assigned_crew`, `disabled_at`, `created_at`,
  `updated_at`, and all four CHECK constraints and both indexes.

**`sessions`**
- RENAME `token_hash` → `token`; Drizzle property `tokenHash` → `token`. Stays
  `text NOT NULL`.
- RENAME index `sessions_token_hash_unique` → `sessions_token_unique`, still UNIQUE on the
  column. Better Auth looks sessions up by exact token, so this index is on the hot read path.
- ADD `updated_at timestamptz NOT NULL DEFAULT now()`. Required, and it has **no**
  library-side default (`defaultValue: false` in the ground truth) — the library always sends
  it, but the DB default keeps a hand-written INSERT and the seed script honest.
- Unchanged: `role` NOT NULL, `assigned_crew` nullable, `expires_at`, `ip_address`,
  `user_agent`, `created_at`, `sessions_user_idx`, `sessions_expires_idx`.

**`accounts`**
- ADD `issuer text NOT NULL`. For email+password the library writes
  `createLocalAccountIssuer('credential')` → `'local:credential'`
  (`@better-auth/core/dist/db/schema/account.mjs:38-40`, used at
  `better-auth/dist/api/routes/sign-up.mjs:246`).
- RENAME `password_hash` → `password`; Drizzle property `password`. Still nullable — null for
  OAuth accounts. The name is worse and the library's `findCredentialAccount` requires it.
- REPLACE UNIQUE `accounts_provider_account_unique (provider_id, account_id)` with UNIQUE
  `accounts_issuer_account_unique (issuer, account_id)`. This is the library's own declared
  index (`getAuthTables` reports `{ fields: ['issuer','accountId'], unique: true }`) and
  matches how sign-in queries: `providerId === 'credential' && issuer === credentialIssuer &&
  accountId === user.id` (`sign-in.mjs:319`). Keeping the old unique key would reject a second
  provider that reuses an `account_id`.
- Unchanged: `id`, `user_id`, `provider_id`, `access_token`, `refresh_token`,
  `access_token_expires_at`, `created_at`, `updated_at`, `accounts_user_idx`.
- Optional and intentionally omitted: `id_token`, `refresh_token_expires_at`, `scope`.

**`verifications`**
- RENAME `value_hash` → `value`; Drizzle property `value`. Stays `text NOT NULL`.
- **DROP UNIQUE `verifications_value_hash_unique`.** Do not re-add it as
  `verifications_value_unique`. `value` is the **user id**, so a unique index breaks the second
  concurrent verification for one user. This is the bug described above.
- ADD `updated_at timestamptz NOT NULL DEFAULT now()`.
- ADD UNIQUE on `identifier`. `findVerificationValue` / `consumeVerificationValue` look up by
  identifier alone and expect at most one row; the identifier carries the random token, so it
  is unique in practice. This replaces the unique index being dropped.
- Reconsider `verifications_identifier_idx (identifier, expires_at)` — the new UNIQUE on
  `identifier` serves the lookup, so the composite index is redundant. `bedrock`'s call.
- Unchanged: `id`, `expires_at`, `created_at`. `consumed_at` is ours, unknown to the library,
  and harmless — the library deletes consumed rows rather than marking them, so it will stay
  null. Keep or drop at `bedrock`'s discretion; prefer dropping, since a column that is always
  null reads as a feature that exists.

**`rate_limits`** (new)
- `key text PRIMARY KEY` — the library declares it unique and always looks up by it.
- `count integer NOT NULL` — Drizzle property `count`.
- `last_request bigint NOT NULL` — Drizzle property `lastRequest`. **bigint**: the library
  declares `bigint: true` and stores `Date.now()` epoch milliseconds, which overflows `integer`.
- Model name is `rateLimit`, so the Better Auth config needs
  `rateLimit: { modelName: 'rate_limits' }` or the schema mapping must key it as `rateLimit`.

**Not a column change, but required for wiring:** the Drizzle adapter resolves models by
`schema[model]` with singular names (`getSchema`, adapter line 56). Our exports are plural, so
the adapter must be passed an explicit map —
`{ user: users, session: sessions, account: accounts, verification: verifications, rateLimit: rateLimits }` —
or `usePlural: true`. `conduit`'s call; the explicit map is clearer and survives a table rename.

**Also required:** `advanced.database.generateId: 'uuid'`. Our primary keys are `uuid` and the
library's default id generator emits a 32-char base-ish string that is not a valid UUID
(`@better-auth/core/dist/db/adapter/get-id-field.mjs:12,28`). Without this, the first insert
fails on type.

## Consequences

- The wiring becomes one configuration file, as intended. No adapter fork, no custom session
  storage, no query interception. Library upgrades are `npm update` and a re-run of
  `getAuthTables` to diff the shape — which is exactly the check that caught this.
- We lose hashed session tokens at rest and accept it, on the reasoning above. Recorded in
  `docs/security-baseline.md` § 3 rather than left as an unexplained absence, because "why is
  this token in plaintext" is a question a reviewer should find answered.
- **`AUTH_SECRET` is now load-bearing for session integrity, not just confidentiality.** It was
  already validated at boot (`requireAuthSecret()`); it is now the single control standing
  between a database dump and live sessions. Rotating it invalidates every session — correct
  behaviour, and the right incident response to a suspected dump.
- Password-reset tokens are hashed at rest, which they were not before under either design,
  since the old schema hashed the wrong column.
- A pre-existing unique-index bug on `verifications` is fixed before it could fire.
- `sessions.updated_at` and `verifications.updated_at` are columns nothing in our code reads.
  They exist because the library writes them.
- The migration is a rewrite of `0000_slice1_core_schema.sql`'s auth section rather than an
  additive `0001`. Nothing is deployed and the seed data is regenerable, so `bedrock` should
  amend `0000` rather than ship a migration that immediately renames columns nobody has.
- Rate limiting moves from "not hardened in phase 1" to done for `/api/auth/**`, with one
  extra table and one config block. Paid external calls (geocoding, email, push) are still
  unthrottled — that is a separate surface and stays on the phase-2 list (TURF-019).

## Rejected

- **Keep `token_hash` with a custom Drizzle adapter wrapper** that hashes on write and on
  the read path's where-clause. Technically possible — wrap `create`, `findOne`, `update`,
  `delete` and rewrite any `where` touching `token`. Rejected: it is a permanent maintenance
  tax on the seam most likely to change between library versions, it must intercept five
  methods correctly forever, and per the threat model it buys nothing against attacker A
  (cookie signing covers it) and nearly nothing against attacker B. Paying an upgrade tax on
  every release for a defence that does not defend is the worst available trade.
- **Keep `token_hash` via `databaseHooks`.** Rejected because it does not work, not because
  it is unattractive: hooks fire on create/update and can rewrite the row, but the **read**
  path is `findSession(token)` doing an equality lookup, and no hook sits there. Sign-in would
  succeed and every subsequent request would fail to find its session.
- **Fork `better-auth`.** Rejected outright. It violates ADR-0011 rule 4 (self-hostable auth
  as a *library*), and a fork of a security-critical dependency means hand-merging upstream
  CVE fixes forever, by one developer, on a portfolio project.
- **`secondaryStorage` (Redis) for sessions**, sidestepping the table shape entirely.
  Rejected: a second datastore against an ~$8/mo target, and ADR-0011 rule 1 is plain
  Postgres only.
- **Drop `sessions.role` / `assigned_crew` and join to `users` per request.** Rejected:
  TURF-011 requires no per-request DB lookup for authorization, and the NOT NULL on
  `sessions.role` is a real enforcement point. `additionalFields` keeps both.
- **Make `sessions.role` nullable** to simplify the hook. Rejected — that is the invariant.
  A session row with no role, read by code that treats missing as "not restricted", is how a
  crew tablet becomes an office login. The hook must fail rather than insert a null.
- **Keep `email_verified_at` alongside `email_verified`.** Rejected: two sources of truth for
  one fact, and the library only ever writes one of them.
- **Rate limiting with default memory storage.** Rejected for serverless: per-instance
  counters under concurrency are not a rate limit. `storage: 'database'` costs one small table.
- **A hand-rolled rate limiter in the route handler.** Rejected: the library's covers the
  auth paths with sensible defaults already, and ours would be one more thing to test.

## Amendment — 2026-12-10: the `issuer` column is gone (better-auth 1.7.30)

Upgrading `better-auth` from 1.7.1 to 1.7.30 to take a security fix broke every sign-in with
`BetterAuthError: Drizzle schema mismatch`. Two library changes met this schema:

1. **`account.issuer` was a 1.7.0–1.7.2 requirement, removed in 1.7.3.** Accounts are matched by
   `providerId` + `accountId` again, as in 1.6. The table above, and the `issuer` column and
   `(issuer, account_id)` index this ADR added, followed 1.7.1 faithfully and are now wrong.
2. **The adapter now checks the schema at runtime** and refuses sign-in on any column it expects
   but cannot find, or any required column it never writes. That flagged the absent OAuth columns
   (`user.image`, `account.idToken`, `account.refreshTokenExpiresAt`, `account.scope`) and our own
   `users.role`, which the library had never been told about.

Re-derived the same way as the original, by executing `getAuthTables` against the installed
1.7.30, and fixed in the schema rather than by turning the check off
(`advanced.database.validateSchema: false`). The check is what caught this; disabling it would
leave the next shape change to fail as a wrong-row lookup instead of a loud error.

- Migration 0012 drops `accounts.issuer` and its index, adds UNIQUE `(provider_id, account_id)`
  (the read path again, and one provider identity is one account), and adds nullable
  `users.image`.
- Migration 0013 adds nullable `id_token`, `refresh_token_expires_at` and `scope` to `accounts`.
  OAuth-only and always null here; the cost is three empty columns.
- `users.role` is declared under `user.additionalFields` with `required: true, input: false`, the
  same fail-closed declaration `sessions.role` already had.

Two migrations rather than one only because `drizzle-kit generate` reads a drop and three adds on
one table as a possible rename and stops for an interactive answer.

**After upgrading Better Auth, restart every instance.** A failed schema check is cached until
restart, so a server that saw the old shape keeps refusing sign-in after the migration lands.
