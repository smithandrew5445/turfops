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

// Fails closed on the read, not just at initialisation: an instance of this module that was
// never injected returns the deny-all provider rather than `undefined`, so a missing wiring step
// denies instead of throwing.
export function getSessionProvider(): SessionProvider {
  return providerGlobal[PROVIDER_KEY] ?? denyAllSessionProvider
}

export function resetSessionProvider(): void {
  providerGlobal[PROVIDER_KEY] = denyAllSessionProvider
}
