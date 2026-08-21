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

## Status: complete and verified by execution. All three steps are done.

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

### Step 3 is done: the sign-in page ships and `IS_AUTH_WIRED` is GONE

`src/app/(public)/sign-in/` exists and works, so the flag that kept `src/proxy.ts` inert was
deleted rather than flipped — along with its branch in that file. The proxy now redirects
unauthenticated traffic to a real screen. Nothing about security changed: the guards deny
independently, because the session provider fails closed, and the proxy was never the boundary
(`docs/security-baseline.md` § 2).

Sign-in goes through a **Server Action** (`src/actions/sign-in.ts`), not a client `fetch`, so the
form still submits before JavaScript loads (ADR-0002). It parses with Zod and returns `Result`
(ADR-0002/0003). It calls **`auth.handler`, not `auth.api.signInEmail`** — deliberately: the rate
limiter lives in `router.onRequest`, which `auth.api.*` bypasses entirely, so the ergonomic helper
would have silently shipped a login with no rate limiting at all.

### Two bugs step 3 found by RUNNING it, both invisible to reading

**1. `nextCookies()` does not flush when you call `auth.handler` yourself.** The plugin's `after`
hook copies Set-Cookie into Next's `cookies()` store from inside the *endpoint* pipeline;
`auth.handler` serialises the result into a `Response` instead. Measured: the returned Response
carried a correct `set-cookie`, while `(await cookies()).getAll()` was `[]`. A correct password
minted a real `sessions` row and the browser never got the cookie — a 200 that signs nobody in.
The Action now copies the header across explicitly, using the library's own
`parseSetCookieHeader` / `toCookieOptions`.

**2. `setSessionProvider` did not reach the pages — the whole app denied.** `session-provider.ts`
is evaluated **more than once per process**: `instrumentation.ts` is bundled separately from the
route graph, so `register()` injected the real provider into one module instance while every page
read `getSessionProvider()` from another, which still held `denyAllSessionProvider`. Proven by
tagging each evaluation with a random id — `set` ran in `3ryzuj`, `/today` read `pvrxb1` and got
`isDenyAll = true`. In dev *and* in `next build` + `next start`.

The symptom was the exact thing TURF-021 exists to fix: sign in, land on `/today`, see "You're
signed out" forever, while `/api/auth/get-session` resolved the same cookie perfectly. The fix is
a `Symbol.for` key on `globalThis` in `session-provider.ts` — still one session source per
process, still one injection point, now genuinely per-process rather than per-module-instance.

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

## What the sign-in page does with all of the above

- Redirects through **`ROLE_HOME`** (`src/lib/auth/route-policy.ts`), never a hardcoded path. The
  role is read back from the freshly-minted session, not from the client or the response body.
- **One generic failure message** for a wrong password and an unknown email alike. The Action
  never inspects *which* credential failed, so the UI cannot undo the API's non-disclosure.
- **Surfaces the 429 in plain language** with the wait in seconds, read from `X-Retry-After` (the
  library's non-standard header name). Verified end to end: `401, 401, 401, 429`.
- **Never renders, logs, or URL-encodes a credential.** The 200 body carries the raw session
  token; the Action discards it without reading it, and an e2e test asserts it appears nowhere in
  the delivered page.

No guard signature changes, and no existing call site changes.

## The one obligation created by putting `role` in the session

TURF-011 requires no per-request DB lookup, so `role` and `assignedCrew` are denormalised
into `sessions`. The cost: **changing a user's role must delete that user's session rows.**
Otherwise a demoted office user keeps office access until the cookie expires (up to 30
days). Any future role-change path must revoke; there is a test asserting the intent in
`src/lib/auth/authorize.test.ts`, but the revocation itself lands with the admin UI.
