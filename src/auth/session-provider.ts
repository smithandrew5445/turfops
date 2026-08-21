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

let activeProvider: SessionProvider = denyAllSessionProvider

// Called once at wiring time (and by tests). Not a general-purpose mutable global: there is
// exactly one session source per process, and injecting it here is what keeps the guards
// testable without a cookie jar.
export function setSessionProvider(provider: SessionProvider): void {
  activeProvider = provider
}

export function getSessionProvider(): SessionProvider {
  return activeProvider
}

export function resetSessionProvider(): void {
  activeProvider = denyAllSessionProvider
}
