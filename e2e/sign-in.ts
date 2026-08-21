import type { Page } from '@playwright/test'

import {
  DEMO_CREW_EMAIL,
  DEMO_CREW_PASSWORD,
  DEMO_OFFICE_EMAIL,
  DEMO_OFFICE_PASSWORD,
} from '../src/db/seed/accounts'

// THE E2E SIGN-IN HELPER (TURF-021). This is what unblocked the 24 `test.fixme`'d specs: they
// were pending on "needs an authenticated session", and there was no form to submit.
//
// IT DRIVES THE REAL FORM rather than POSTing to /api/auth/sign-in/email and injecting the
// cookie. Seeding a cookie would be faster and would make every populated-state test pass — while
// testing a code path no user takes, and leaving the sign-in page itself uncovered. The whole
// point of this ticket is that the app is reachable through its own front door, so the tests walk
// through it.
//
// Credentials are IMPORTED from the seed, never retyped. A password literal duplicated here is
// one that silently rots when the seed changes, and the failure would look like a broken sign-in
// page rather than a stale test.

export const CREDENTIALS = {
  office: { email: DEMO_OFFICE_EMAIL, password: DEMO_OFFICE_PASSWORD },
  crew: { email: DEMO_CREW_EMAIL, password: DEMO_CREW_PASSWORD },
} as const

/**
 * Where each role lands after signing in — `ROLE_HOME` (src/lib/auth/route-policy.ts).
 *
 * THIS IS THE UPDATE THE OLD COMMENT ASKED FOR. Both roles used to land on `/today` because no
 * office landing page existed; TURF-023 built `/board`, so the wait is now per-role.
 *
 * Duplicated here as a literal rather than imported from `@/lib/auth`. Playwright specs run
 * outside the Next module graph, and an assertion that reads the same constant the app reads
 * would pass no matter what that constant said — which is exactly how `/dashboard` and `/field`
 * sat in ROLE_HOME while delivering a 404. A literal makes the redirect a claim about behaviour.
 */
const ROLE_LANDING = {
  office: '**/board',
  crew: '**/today',
} as const satisfies Record<keyof typeof CREDENTIALS, string>

/** Signs in through the form and waits for that role's redirect to land. */
export async function signIn(page: Page, as: keyof typeof CREDENTIALS): Promise<void> {
  const { email, password } = CREDENTIALS[as]

  await page.goto('/sign-in')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()

  // Waits for the navigation the Action performs, so a test that follows this call cannot race
  // the redirect and assert against the sign-in page.
  await page.waitForURL(ROLE_LANDING[as])
}
