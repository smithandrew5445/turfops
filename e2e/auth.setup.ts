import { expect, test as setup } from '@playwright/test'

import { CREDENTIALS, signIn } from './sign-in'

// AUTH SETUP — runs once per role before the suite, and saves the resulting session to disk for
// every other spec to reuse (`storageState` in playwright.config.ts).
//
// THIS EXISTS BECAUSE THE RATE LIMITER IS REAL, and that is the honest reason rather than a
// performance one. Sign-in is capped at 3 attempts per 10 seconds per IP
// (docs/security-baseline.md § 3a), and the limiter counts SUCCESSES too. The suite runs
// `fullyParallel` across two projects, so a per-test sign-in would have every test after the
// third hitting a 429 — and those tests would fail for a reason that has nothing to do with what
// they assert. Weakening or disabling the limiter to make the suite green would delete a
// production security control to suit a test, which is the wrong direction entirely.
//
// The sign-in FORM is still covered end to end, by e2e/sign-in.spec.ts. That file drives the real
// page, and it is also where the rate limit itself is asserted — deliberately, because a spec
// that intentionally trips the limiter must be the only one doing so.
//
// These files hold a live session cookie for a demo account against a throwaway database. They
// are written to .auth/ which is gitignored; nothing here is a real credential (the seeded logins
// are non-secret by design — src/db/seed/accounts.ts).

for (const [index, role] of (Object.keys(CREDENTIALS) as (keyof typeof CREDENTIALS)[]).entries()) {
  setup(`authenticate as ${role}`, async ({ page }) => {
    // A distinct client IP per role, for the reason documented at length in e2e/sign-in.spec.ts:
    // the limiter keys on IP + path, so without this the two sign-ins here spend from one 3-per-10s
    // budget that e2e/sign-in.spec.ts then needs. 198.51.100.x is TEST-NET-2 (RFC 5737), a
    // different reserved block from the one that file uses, so the two can never collide.
    await page.setExtraHTTPHeaders({ 'x-forwarded-for': `198.51.100.${index + 1}` })

    await signIn(page, role)

    // Proves the session actually works before it is saved. Without this, a broken sign-in would
    // write an empty storage state and every downstream spec would fail on its own assertion
    // instead of here — turning one clear failure into twenty confusing ones.
    await expect(page.getByText('You’re signed out')).toHaveCount(0)

    await page.context().storageState({ path: `.auth/${role}.json` })
  })
}
