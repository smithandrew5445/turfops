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

**The real question is `sessions.token_hash`.** We deliberately store SHA-256 of the cookie token
so a leaked dump does not hand over live sessions; Better Auth stores the raw token and looks it
up by equality. Pointing `session.fields.token` at `token_hash` would type-check while storing
plaintext in a column named `token_hash` — defeating the property and lying in the name.

One fact that bears on it: Better Auth **HMAC-signs the session cookie** with `AUTH_SECRET`
(`node_modules/better-auth/dist/cookies/index.mjs:172`), so a dump alone is not enough to mint a
cookie. `sentinel` owns the ruling; see ADR-0012 once written.

Until that lands, `IS_AUTH_WIRED` stays `false` and `denyAllSessionProvider` stays in place.
Everything fails closed.

The stub is `denyAllSessionProvider`: it returns `null`, so **every guard denies**. That is
deliberate. A stub returning a fake office session would make every Action look authorized
in development and would ship that way.

## To finish the wiring

1. `npm i better-auth` (+ a password hasher if not bundled).
2. `bedrock`: add `export * from './auth'` to `src/db/schema/index.ts`, then
   `npm run db:generate`.
3. Create `src/auth/better-auth.ts` configuring Better Auth against the Drizzle adapter,
   pointing at `users` / `sessions` / `accounts` / `verifications` from
   `src/db/schema/auth.ts`, with `SESSION_COOKIE_OPTIONS` from `config.ts` and
   `additionalFields: { role, assignedCrew }` copied into the session.
4. Implement a real `SessionProvider` that calls it, and `setSessionProvider(...)` it once
   at startup.
5. Add `src/app/api/auth/[...all]/route.ts`.
6. Rate-limit that route handler (see `docs/security-baseline.md` § Not hardened yet).

Nothing above changes a single call site. The guards' signatures are final.

## The one obligation created by putting `role` in the session

TURF-011 requires no per-request DB lookup, so `role` and `assignedCrew` are denormalised
into `sessions`. The cost: **changing a user's role must delete that user's session rows.**
Otherwise a demoted office user keeps office access until the cookie expires (up to 30
days). Any future role-change path must revoke; there is a test asserting the intent in
`src/lib/auth/authorize.test.ts`, but the revocation itself lands with the admin UI.
