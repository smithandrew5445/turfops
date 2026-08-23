import type { Session } from '@/lib/auth'

// The seam Better Auth plugs into. Everything above this line (guards, Actions, tests) talks
// to `SessionProvider`; only this seam knows how a session is actually retrieved.
//
// WHY A SEAM AND NOT A DIRECT CALL: `better-auth` is not yet an installed dependency (see
// src/auth/README.md — adding it means editing package.json, which is another agent's file
// this pass) and a Next 15 → 16 upgrade is imminent. The seam means wiring the real library
// is one file, and the authorization model, its tests, and every call site are finished and
// correct today rather than blocked on it.
export type SessionProvider = {
  // Null means "no usable session". Never throws for the unauthenticated case — that is an
  // expected outcome, and the guard turns it into a Result (ADR-0003 § 1).
  getSession(): Promise<Session | null>
}

// Fails closed. Every guard therefore denies until a real provider is installed, which is
// the correct default: a stub that returned a fabricated office session would make every
// Server Action look authorized in development and ship that way.
export const denyAllSessionProvider: SessionProvider = {
  async getSession() {
    return null
  },
}

// Test/seed double. Exported from a non-test file on purpose so e2e and the demo seed can
// use it, and guarded so it can never be the provider in production.
export function fixedSessionProvider(session: Session | null): SessionProvider {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('fixedSessionProvider must never be used in production.')
  }
  return {
    async getSession() {
      return session
    },
  }
}

/**
 * THE ACTIVE PROVIDER LIVES ON `globalThis`, AND IT HAS TO. This is not defensive style — a
 * module-scope `let` here is a bug that silently denies every request in the built app.
 *
 * Next.js evaluates this module MORE THAN ONCE per server process. `src/instrumentation.ts` is
 * bundled separately from the app's route graph, so `register()` sets the provider in one
 * instance of this module while every page reads `getSessionProvider()` from a different one.
 * That second instance still holds its initialiser, `denyAllSessionProvider`.
 *
 * Measured, in dev AND in `next build` + `next start`, by tagging each evaluation with a random
 * id (TURF-021): `set` ran in instance `3ryzuj`; the `/today` render called `get` in instance
 * `pvrxb1` and got `isDenyAll = true`. The consequence was the exact bug this ticket exists to
 * remove: a correct password minted a real `sessions` row, set a valid signed cookie, redirected
 * to `/today` — and `/today` rendered "You're signed out", forever, because its copy of this
 * module had never been injected. `/api/auth/get-session` resolved the very same cookie
 * correctly, which is what made it look like a page bug rather than a wiring one.
 *
 * A `globalThis` key is the standard remedy for Next module duplication and it changes nothing
 * about the design: there is still exactly ONE session source per process, still one injection
 * point, and the seam and its tests are untouched. It is now genuinely per-process rather than
 * per-module-instance, which is what "one session source per process" always meant.
 *
 * A Symbol key, not a string: it cannot collide with a library's global and cannot be reached by
 * a typo'd property access.
 */
const PROVIDER_KEY = Symbol.for('turfops.auth.sessionProvider')

type ProviderGlobal = typeof globalThis & { [PROVIDER_KEY]?: SessionProvider }

const providerGlobal = globalThis as ProviderGlobal

// Called once at wiring time (and by tests). Not a general-purpose mutable global: there is
// exactly one session source per process, and injecting it here is what keeps the guards
// testable without a cookie jar.
export function setSessionProvider(provider: SessionProvider): void {
  providerGlobal[PROVIDER_KEY] = provider
}

/**
 * A LAZY INSTALLER, SET BY THE WIRING LAYER, USED ONLY IF `register()` NEVER RAN HERE.
 *
 * `src/instrumentation.ts` cannot be relied on to have run in the isolate serving a given
 * request. Next's own docs promise `register()` runs "once when a new Next.js server instance is
 * initiated" — true and sufficient under `next start` and in Docker, where there IS one long-lived
 * process. On Vercel every route is a separate serverless function with its own module registry and
 * its own `globalThis`, so a provider installed while rendering one route is simply absent in the
 * next.
 *
 * FOUND IN PRODUCTION, NOT IN TESTING, and the symptom was precisely the one the block above
 * describes: sign-in returned 200 and set a valid cookie, `/api/auth/get-session` resolved that
 * same cookie correctly, and every PAGE rendered "You're signed out". A route handler and a page
 * are different functions on Vercel; only the page's isolate was uninjected.
 *
 * That this is the second appearance of one bug is the useful part. The `globalThis` key fixed
 * per-MODULE duplication; it cannot fix per-ISOLATE duplication, because there is no shared process
 * to hold the value. So the read path stops depending on a prior write having happened at all.
 */
type LazyInstaller = () => SessionProvider
const INSTALLER_KEY = Symbol.for('turfops.auth.sessionProviderInstaller')
type InstallerGlobal = typeof globalThis & { [INSTALLER_KEY]?: LazyInstaller }
const installerGlobal = globalThis as InstallerGlobal

/**
 * Register how to BUILD the real provider, without building it yet.
 *
 * Called from `src/instrumentation.ts` alongside `setSessionProvider`, so the production wiring is
 * still declared in exactly one place. It is a factory rather than an instance because this module
 * must not import `better-auth-session-provider` — that file is `server-only` and reaches Postgres,
 * and a static import would drag the driver into every runtime that evaluates this module,
 * including edge.
 */
export function setSessionProviderInstaller(installer: LazyInstaller): void {
  installerGlobal[INSTALLER_KEY] = installer
}

/**
 * STILL FAILS CLOSED, and that property is unchanged — which is the whole reason this is safe.
 *
 * Order of preference:
 *   1. An explicitly injected provider. Tests and the seed depend on this winning, always.
 *   2. The lazy installer, if the wiring layer registered one. This is the serverless path.
 *   3. `denyAllSessionProvider`. No wiring, no session — a missing step denies rather than throws.
 *
 * The installer result is CACHED via `setSessionProvider`, so the cost is one construction per
 * isolate rather than one per request.
 *
 * An installer that throws is swallowed to deny: a broken wiring step must not turn every page into
 * a 500, and the alternative — surfacing the throw — would make an unauthenticated visitor's first
 * page load an error screen rather than a sign-in prompt.
 */
export function getSessionProvider(): SessionProvider {
  const injected = providerGlobal[PROVIDER_KEY]
  if (injected !== undefined) return injected

  const installer = installerGlobal[INSTALLER_KEY]
  if (installer !== undefined) {
    try {
      const built = installer()
      providerGlobal[PROVIDER_KEY] = built
      return built
    } catch {
      return denyAllSessionProvider
    }
  }

  return denyAllSessionProvider
}

export function resetSessionProvider(): void {
  providerGlobal[PROVIDER_KEY] = denyAllSessionProvider
}

/**
 * Clear BOTH the provider and the lazy installer, for tests that assert the uninjected default.
 *
 * `resetSessionProvider` deliberately still pins deny-all rather than clearing the key, because a
 * test that resets and then expects denial must not fall through to a real installer left behind by
 * another test file in the same process.
 */
export function clearSessionProviderWiring(): void {
  delete providerGlobal[PROVIDER_KEY]
  delete installerGlobal[INSTALLER_KEY]
}
