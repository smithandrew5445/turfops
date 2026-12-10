import 'server-only'

import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { nextCookies } from 'better-auth/next-js'
import { eq } from 'drizzle-orm'

import { db } from '@/db/client'
import { accounts, rateLimits, sessions, users, verifications } from '@/db/schema/auth'
import { isRole } from '@/lib/auth'

import { postgresRateLimitStorage } from './rate-limit-storage'
import {
  SESSION_COOKIE_NAME,
  SESSION_COOKIE_OPTIONS,
  SESSION_DURATION_MS,
  SESSION_REFRESH_THRESHOLD_MS,
  requireAuthSecret,
  requireAuthUrl,
} from './config'

// The Better Auth instance. ADR-0012 is authoritative for every choice in here, and each
// non-obvious one is annotated with the file in node_modules that forced it — this config was
// derived by reading and then EXECUTING the installed better-auth@1.7.1, not from documentation.
//
// EMAIL + PASSWORD ONLY. No OAuth, no magic links, no social providers. Portability budget
// rule 4 (CLAUDE.md): self-hostable auth as a library, never per-user vendor pricing. Adding a
// social provider adds a vendor to the critical path of signing in at 4am during a snow event.

/**
 * LAZY, AND THAT IS A HARD CONSTRAINT — not a preference.
 *
 * `export const auth = betterAuth({...})` runs the constructor at MODULE LOAD. The constructor
 * touches `AUTH_SECRET` and `AUTH_URL` through `requireAuthSecret()` / `requireAuthUrl()`, and
 * the adapter closes over `db`. Next imports every route module during build data collection, so
 * a module-scope instance makes `npm run build` require a live `DATABASE_URL` and a real secret.
 * The Dockerfile builds without either on purpose: a build that needs production credentials is
 * a build nobody can reproduce in CI or on a laptop.
 *
 * This is the same failure `src/db/client.ts` documents, and the same fix — memoize behind a
 * function, then hand out a Proxy that defers until first property access. A previous attempt at
 * this wiring built a db client at module scope and broke exactly this.
 */
type Auth = ReturnType<typeof createAuth>

let instance: Auth | undefined

function getAuth(): Auth {
  instance ??= createAuth()
  return instance
}

function createAuth() {
  return betterAuth({
    // Read here, inside the factory, so an unset secret fails at first use rather than at
    // import — which is what keeps `next build` working without credentials.
    secret: requireAuthSecret(),
    baseURL: requireAuthUrl(),

    database: drizzleAdapter(db, {
      provider: 'pg',

      // EXPLICIT AND SINGULAR-KEYED, and this is the whole compatibility surface.
      //
      // The adapter resolves a model with `schema[model]` using the library's SINGULAR model
      // names (`getSchema`, @better-auth/drizzle-adapter/dist/index.mjs:56). Our exports are
      // plural, so without this map every lookup misses. `usePlural: true` would also work for
      // four of the five, but it derives table keys by string mangling — the map is explicit,
      // survives a table rename, and fails at compile time rather than at first sign-in.
      //
      // NOTE THE KEY `rateLimit`, NOT `rate_limits`. The model name is camelCase `rateLimit`
      // even though the SQL table is `rate_limits`; keying it by the table name silently
      // disables rate limiting, because the adapter would find no model and the limiter would
      // throw on the first request it tried to count.
      schema: {
        user: users,
        session: sessions,
        account: accounts,
        verification: verifications,
        rateLimit: rateLimits,
      },
    }),

    emailAndPassword: {
      enabled: true,

      // No self-service signup. This is a single-operator business with two demo logins and a
      // handful of real crew accounts created by the owner; an open `/sign-up` endpoint on a
      // public portfolio deployment is an invitation to fill the users table with strangers.
      disableSignUp: true,
    },

    // `users.role` is NOT NULL with no default, and better-auth ≥1.7.x checks the schema at runtime:
    // an undeclared required column the library never writes makes it refuse EVERY sign-in
    // ("Required columns Better Auth never writes"). Declaring it is what the check needs.
    //
    // `required: true` with `input: false` fails closed: no request can set a role, and a user
    // created through the library (sign-up is disabled above) would fail the insert rather than
    // land with a default role. Roles are assigned by the seed and, later, by the office.
    user: {
      additionalFields: {
        role: { type: 'string', required: true, input: false },
      },
    },

    session: {
      // Seconds, not milliseconds — the library's unit (`expiresIn?: number` … "should be in
      // seconds", @better-auth/core init-options). Our constants are ms, so both divide.
      expiresIn: SESSION_DURATION_MS / 1000,
      updateAge: SESSION_REFRESH_THRESHOLD_MS / 1000,

      // `role` and `assignedCrew` are denormalised onto `sessions` so authorization needs no
      // per-request join (TURF-011). They must be DECLARED here or the adapter's
      // `checkMissingFields()` treats them as unknown, and `getSession` will not return them.
      //
      // `input: false` IS THE SECURITY PROPERTY, not a formality: it forbids either field from
      // being set by request payload. Without it a caller could post `role: 'office'` to a
      // session-creating endpoint and the library would carry it through to the insert.
      additionalFields: {
        role: { type: 'string', required: true, input: false },
        assignedCrew: { type: 'string', required: false, input: false },
      },
    },

    databaseHooks: {
      session: {
        create: {
          /**
           * WITHOUT THIS HOOK EVERY SIGN-IN FAILS. `sessions.role` is NOT NULL with no database
           * default, and the library never sends it — it knows nothing about our role model. So
           * the insert violates the constraint on the very first sign-in.
           *
           * IT THROWS RATHER THAN INSERTING A NULL, DELIBERATELY. That NOT NULL is a database
           * guarantee that a user with no role cannot become an office user (ADR-0012 §
           * Rejected, "Make sessions.role nullable"). A session row with no role, read later by
           * code that treats missing as "not restricted", is precisely how a crew tablet becomes
           * an office login. Failing the sign-in is the correct direction to be wrong in.
           */
          async before(session) {
            const [user] = await db
              .select({ role: users.role, assignedCrew: users.assignedCrew })
              .from(users)
              .where(eq(users.id, session.userId))
              .limit(1)

            // No user row for a userId the library just authenticated means the row was deleted
            // mid-flight, or the adapter is pointed at the wrong schema. Neither is a session we
            // should mint.
            if (!user) {
              throw new Error('Cannot create a session: the user row was not found.')
            }

            // Defence in depth against a bad enum value arriving from a hand-edited row or a
            // future migration. `isRole`, not `isEnabledRole`: a `customer` row is storable and
            // the GUARDS reject it (ENABLED_ROLES), so rejecting it here too would be a second
            // policy in a second place, which is how the two drift.
            if (!isRole(user.role)) {
              throw new Error('Cannot create a session: the user has no valid role.')
            }

            return {
              data: {
                ...session,
                role: user.role,
                assignedCrew: user.assignedCrew,
              },
            }
          },
        },
      },
    },

    verification: {
      // THE LOAD-BEARING HASHING, and the replacement for the session-token hashing ADR-0012
      // gave up. Routes every identifier through SHA-256 + base64url on both write and read
      // (better-auth/dist/db/verification-token-storage.mjs), so lookups still work.
      //
      // It matters because THE SECRET IS IN `identifier`, not in `value`: password reset writes
      // `identifier: 'reset-password:' + token` and `value: user.id`
      // (better-auth/dist/api/routes/password.mjs:75-78). A reset token grants account takeover
      // in one request and, unlike the session cookie, is NOT protected by an HMAC — it arrives
      // as a plain URL segment. An attacker holding only a database dump with one unexpired
      // reset row would otherwise walk straight into an account.
      storeIdentifier: 'hashed',
    },

    rateLimit: {
      // Postgres, not memory. The default `'memory'` is per-process, and on Vercel that means a
      // counter that dies with the lambda instance — under the concurrency credential stuffing
      // creates, close to no counter at all. The library already ships sensible limits for the
      // auth paths (3 per 10s on /sign-in, /sign-up, /change-password;
      // better-auth/dist/api/rate-limiter/index.mjs § getDefaultSpecialRules).
      //
      // `customStorage`, NOT `storage: 'database'`, AND THIS IS A DEPARTURE FROM ADR-0012 § 5.
      // The ADR's `storage: 'database'` was verified by reading the limiter; running it shows the
      // counter cannot advance past 1 on our schema, so the limit denies from the SECOND request
      // onward and locks the owner out after one typo. The full root cause — the library declares
      // no `id` field for the `rateLimit` model, while its own Drizzle adapter's `incrementOne`
      // requires one — is documented in ./rate-limit-storage.ts. `customStorage` is the
      // library's own seam for this and takes precedence over `storage`.
      customStorage: postgresRateLimitStorage,

      // Enabled outside production too. The default is production-only, which means the one
      // environment where we could notice a misconfigured limiter never exercises it.
      enabled: true,
    },

    advanced: {
      database: {
        // MANDATORY. Our primary keys are `uuid`; the library's default generator emits a
        // 32-char non-UUID string (@better-auth/core/dist/db/adapter/get-id-field.mjs:12,28) and
        // the first insert fails on type.
        generateId: 'uuid',
      },

      // COOKIE NAMING, AND WHY `useSecureCookies` IS FALSE HERE WITHOUT WEAKENING ANYTHING.
      //
      // `src/auth/config.ts` owns the cookie name, because `src/proxy.ts` reads the same
      // constant — if the library and the proxy disagree on the name, the proxy can never see a
      // session and the redirect logic is silently dead.
      //
      // We want exactly `__Host-turfops_session` in production. `__Host-` pins the cookie to
      // this exact host with Path=/ and forbids Domain, so a preview deploy or a marketing
      // subdomain cannot set or read a session cookie. The library only knows how to prepend
      // `__Secure-` (createCookieGetter, better-auth/dist/cookies/index.mjs:23,32) and would
      // produce the nonsense name `__Secure-__Host-turfops_session`, which browsers reject
      // outright because it carries the `__Host-` prefix without satisfying its rules.
      //
      // So we suppress the library's prefixing and supply the finished name ourselves. That
      // costs no security: `useSecureCookies` controls the prefix AND the default `secure`
      // attribute, and `defaultCookieAttributes` below sets `secure` explicitly for every
      // cookie the library issues, not just the named one.
      useSecureCookies: false,
      defaultCookieAttributes: SESSION_COOKIE_OPTIONS,
      cookies: {
        session_token: {
          name: SESSION_COOKIE_NAME,
          attributes: SESSION_COOKIE_OPTIONS,
        },
      },
    },

    // MUST BE LAST IN THE PLUGIN LIST. It flushes the library's Set-Cookie headers through
    // Next's `cookies()` store, which is what makes a Server Action sign-in actually set the
    // cookie. A plugin registered after it would have its cookies dropped.
    plugins: [nextCookies()],
  })
}

/**
 * The instance. A Proxy, for the lazy-construction reason documented on `getAuth` — importing
 * this module costs nothing and reads no environment variable.
 */
export const auth: Auth = new Proxy({} as Auth, {
  get(_target, property, receiver) {
    return Reflect.get(getAuth(), property, receiver)
  },
  has(_target, property) {
    return Reflect.has(getAuth(), property)
  },
})
