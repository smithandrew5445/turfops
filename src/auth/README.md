# src/auth — server-side authentication and the guards

Policy lives in `src/lib/auth/` (framework-free, unit-tested). Mechanism lives here
(`server-only`, reads cookies). The split is what lets every role/permission pair be tested
without a request.

| File | Purpose |
|---|---|
| `guard.ts` | `requirePermission` / `requireRole` / `requireSession`. **The first statement of every Server Action.** |
| `session-provider.ts` | The one seam that knows how a session is retrieved. Fails closed. |
| `config.ts` | Cookie name and attributes, session lifetime, secret validation. |

## Status: interface complete, Better Auth not yet wired

The role model, the guards, the route policy, the crew-restriction invariants, and their
tests are **finished and correct**. What is not done is the Better Auth library itself.

Why it is stubbed rather than half-installed:

1. ~~`better-auth` is not in `package.json`.~~ **Resolved** — `better-auth@^1.7.1` is installed.
2. ~~A Next 15 → 16 upgrade is imminent.~~ **Resolved** — the upgrade landed 2026-08-21 in
   `32e2e5d`. Wiring the auth route handler now crosses no pending major version.
3. ~~`src/db/schema/auth.ts` has no migration generated.~~ **Resolved** — it is exported from
   `schema/index.ts` (`4778419`), and `drizzle/0000_slice1_core_schema.sql` already creates all
   four tables: `users`, `accounts`, `sessions`, `verifications`.

All three original reasons are gone — but **a fourth, real blocker was found on 2026-08-21** and
it is an architectural decision, not a wiring step.

**The installed `better-auth@1.7.1` expects a different table shape than we built.** Verified by
running `getAuthTables({emailAndPassword:{enabled:true}})` from `@better-auth/core/db` against the
installed package, not from memory. The Drizzle adapter calls `checkMissingFields()` on every
insert and throws, so each gap below is a hard failure at first sign-in:

| Model | Library requires | We have |
|---|---|---|
| user | `emailVerified` **boolean** | `email_verified_at timestamptz` |
| session | `token` (raw), `updatedAt` | `token_hash`, no `updated_at` |
| account | `issuer` | absent |
| verification | `value` (raw), `updatedAt` | `value_hash`, no `updated_at` |

Name-only differences (`password`→`password_hash`, plural tables) are solvable through
`options.account.fields` / `usePlural`. The rest need columns, so they need a migration.

### Ruled on: ADR-0012

`docs/decisions/0012-better-auth-owns-the-session-table-shape.md` settles it and carries the
**exact column-by-column spec** `bedrock` needs. Summary:

**Better Auth owns the table shape.** Where the library requires a column we provide it with the
library's name and type; our extras ride along as `additionalFields`.

**`sessions.token` stores the raw token — the hashing is dropped.** Better Auth HMAC-signs the
session cookie with `AUTH_SECRET` (`better-auth/dist/cookies/index.mjs:172`) and rejects an
unverifiable cookie *before* the DB lookup. So an attacker with only a dump was already stopped,
and an attacker who also holds `AUTH_SECRET` can forge or insert a session anyway. The hash
defended a threat that was either already covered or already lost. Full threat model in the ADR
and in `docs/security-baseline.md` § 3.

**Hashing moves to where it pays: `verification.storeIdentifier: 'hashed'`.** A reset token
grants account takeover in one request and travels as a plain URL segment with no cookie
signature protecting it. Our old `verifications.value_hash` hashed the **user id**, not the token
(`better-auth/dist/api/routes/password.mjs:75-78` puts the secret in `identifier`) — and its
unique index would have broken a user's second concurrent verification. Bug found and fixed in
the spec.

**`sessions.role` NOT NULL survives** as `session.additionalFields` (`input: false`) populated by
`databaseHooks.session.create.before`. That NOT NULL is what makes "a user with no role must not
become an office user" a database guarantee.

**The `rate_limits` table ships in the same migration** — Better Auth's own limiter with
`storage: 'database'` (memory storage is per-lambda and therefore not a limit). Baseline § 3a.

Also required, or the first insert fails: `advanced.database.generateId: 'uuid'` (our PKs are
`uuid`; the library's default id is not a valid UUID), and an explicit singular→plural schema map
for the adapter.

Until `bedrock` lands the migration, `IS_AUTH_WIRED` stays `false` and `denyAllSessionProvider`
stays in place. Everything fails closed.

The stub is `denyAllSessionProvider`: it returns `null`, so **every guard denies**. That is
deliberate. A stub returning a fake office session would make every Action look authorized
in development and would ship that way.

## To finish the wiring

1. ~~`npm i better-auth`~~ — done, `better-auth@^1.7.1`.
2. ~~`export * from './auth'` in `src/db/schema/index.ts`~~ — done.
3. **`bedrock`: apply the ADR-0012 column spec** to `src/db/schema/auth.ts`, add the
   `rate_limits` table, and amend `drizzle/0000_slice1_core_schema.sql` (nothing is deployed, so
   amend rather than ship a rename migration). **This is the current blocker.**
4. Create `src/auth/better-auth.ts` configuring Better Auth against the Drizzle adapter with an
   explicit singular→plural schema map, `SESSION_COOKIE_OPTIONS` from `config.ts`,
   `session.additionalFields: { role, assignedCrew }` (`input: false`) plus the
   `databaseHooks.session.create.before` hook that populates them,
   `verification.storeIdentifier: 'hashed'`, `rateLimit.storage: 'database'`, and
   `advanced.database.generateId: 'uuid'`.
5. Implement a real `SessionProvider` that calls it, and `setSessionProvider(...)` it once
   at startup.
6. Add `src/app/api/auth/[...all]/route.ts`. Better Auth's limiter covers its own routes once
   step 4 is done — no hand-rolled throttle needed here (`docs/security-baseline.md` § 3a).
7. Flip `IS_AUTH_WIRED` in `src/auth/config.ts`.

Nothing above changes a single call site. The guards' signatures are final.

## The one obligation created by putting `role` in the session

TURF-011 requires no per-request DB lookup, so `role` and `assignedCrew` are denormalised
into `sessions`. The cost: **changing a user's role must delete that user's session rows.**
Otherwise a demoted office user keeps office access until the cookie expires (up to 30
days). Any future role-change path must revoke; there is a test asserting the intent in
`src/lib/auth/authorize.test.ts`, but the revocation itself lands with the admin UI.
