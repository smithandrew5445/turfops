# src/auth — server-side authentication and the guards

Policy lives in `src/lib/auth/` (framework-free, unit-tested). Mechanism lives here
(`server-only`, reads cookies). The split is what lets every role/permission pair be tested
without a request.

| File | Purpose |
|---|---|
| `guard.ts` | `requirePermission` / `requireRole` / `requireSession`. **The first statement of every Server Action.** |
| `session-provider.ts` | The one seam that knows how a session is retrieved. Fails closed. |
| `config.ts` | Cookie name and attributes, session lifetime, secret validation. |
| `better-auth.ts` | The Better Auth instance. Email+password only, constructed **lazily**. |
| `better-auth-session-provider.ts` | The real `SessionProvider`. Maps Better Auth's session onto our `Session`. |
| `rate-limit-storage.ts` | Atomic Postgres rate-limit counter. Exists because `storage: 'database'` is broken — see below. |

## Status: wired and verified by execution. Step 3 (the sign-in page) is outstanding.

The role model, the guards, the route policy and the crew-restriction invariants were already
finished. Better Auth is now wired to them: `bedrock` landed the ADR-0012 schema in `ef14c9e`,
and `conduit` wired the library on top of it.

**Every claim below was verified by RUNNING the library against live Postgres**, not by reading
it — a throwaway database, `drizzle/0000_slice1_core_schema.sql` applied, `npm run db:seed`, then
a real sign-in. That distinction matters here: ADR-0012 was written from a careful reading, and
one of its conclusions turned out to be wrong in practice (see the rate-limit note below).

Confirmed working:

- Sign-in as `demo.office@turfops.example` returns **200** with a `turfops_session` cookie
  (`Max-Age=2592000; Path=/; HttpOnly; SameSite=Lax`).
- The `sessions` row is created with **`role = 'office'`** and `assigned_crew = null`; the crew
  login yields `role = 'crew'`, `assigned_crew = 'Crew A'`.
- `/api/auth/get-session` resolves that cookie back to a session, and `toAppSession` maps it to a
  `Session` with the correct role.
- A **wrong password returns 401** and creates no session row. An **unknown email returns the
  identical body** — `{"message":"Invalid email or password","code":"INVALID_EMAIL_OR_PASSWORD"}`
  — so the response does not reveal whether an address exists.
- The `session.create.before` hook **throws rather than inserting a null role**, and no orphan
  session row is left behind.

### What is deliberately NOT done: `IS_AUTH_WIRED` is still `false`

Flipping it is **step 3 (`palette`, TURF-021)**, together with the `/sign-in` page. Flipping it
first would send every unauthenticated request to a route that does not exist yet. Nothing about
security depends on the flag: the guards already deny, because the session provider fails closed
and the proxy was never the boundary (`docs/security-baseline.md` § 2).

### Where the library disagreed with ADR-0012: `rateLimit.storage: 'database'` does not work

ADR-0012 § 5 specifies `storage: 'database'`, verified by reading the limiter. **Running it shows
the counter never advances past 1**, so the limit fires on the *second* request and then latches
— every later request is a 429 for the rest of the window, including a legitimate one. Measured:
six wrong-password sign-ins returned `401, 429, 429, 429, 429, 429` with `count = 1`.

The cause is an incompatibility between two things ADR-0012 got individually right:
`getAuthTables()` declares the `rateLimit` model with **no `id` field** (so `key` is correctly the
primary key), but the Drizzle adapter's `incrementOne` resolves `schemaModel['id']` and bails with
`if (!idColumn) return null` before building the UPDATE. The limiter reads that null as "limit
reached".

**A deny-everything limiter is worse than no limiter** — it locks the owner out at 4am after one
typo. So `rate-limit-storage.ts` implements the library's own `customStorage` seam with one atomic
`INSERT … ON CONFLICT … DO UPDATE … WHERE` statement. Now measured: `401, 401, 401, 429, 429, 429`
with `count = 3`, `X-Retry-After: 10`, per-IP isolation, and the window resetting rather than
latching. The schema is unchanged — this is a config-level fix, not a migration.

### The other trap: the route handler must not touch `auth` at module scope

The library's documented one-liner is `export const { GET, POST } = toNextJsHandler(auth.handler)`.
**That breaks `npm run build` with no environment.** `auth.handler` is a property read, so it wakes
the lazy proxy while Next is collecting page data, and the build dies with `AUTH_SECRET is
missing`. The route wraps the call in a function instead, so the read happens per request.
`requireAuthSecret()` was deliberately **not** weakened to accommodate the build.

## What step 3 (`palette`, TURF-021) needs to do

1. Build `src/app/(public)/sign-in/`. The endpoint is **`POST /api/auth/sign-in/email`** with
   `{ email, password }`; on success it sets the session cookie and the page redirects to
   `ROLE_HOME[role]` (`src/lib/auth/route-policy.ts`).
2. **Flip `IS_AUTH_WIRED` to `true`** in `config.ts` and delete the flag's branch in
   `src/proxy.ts`. Do this in the same change as the page, never before it.
3. If sign-in goes through a **Server Action** rather than a fetch to the route handler, that
   Action is a public endpoint: it must parse its input with Zod and return `Result`
   (ADR-0002/0003). The handler itself needs no schema because the library validates its own
   endpoints; an Action we write does not inherit that.
4. **Surface the 429.** The limiter is real and returns `X-Retry-After` (not the standard
   `Retry-After`) after 3 attempts in 10 seconds. Without a message for it, a mistyped password
   three times looks like a broken form.
5. **Keep the failure message generic.** The API deliberately returns one body for both a wrong
   password and an unknown email. Rendering "no account with that email" would undo that.

No guard signature changes, and no existing call site changes.

## The one obligation created by putting `role` in the session

TURF-011 requires no per-request DB lookup, so `role` and `assignedCrew` are denormalised
into `sessions`. The cost: **changing a user's role must delete that user's session rows.**
Otherwise a demoted office user keeps office access until the cookie expires (up to 30
days). Any future role-change path must revoke; there is a test asserting the intent in
`src/lib/auth/authorize.test.ts`, but the revocation itself lands with the admin UI.
