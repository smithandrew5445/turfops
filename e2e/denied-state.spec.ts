import { expect, test } from './fixtures'

import { propertyId } from '../src/db/seed/data'

// THE DENIED STATE — what a signed-OUT visitor sees on the two Slice 1 screens.
//
// Moved here from e2e/screens.spec.ts by TURF-021, unchanged in substance. Those specs now run
// with a real session (e2e/auth.setup.ts), so the denied state needs a project with no
// `storageState` — this file runs in `signed-out` alongside the sign-in page.
//
// STILL WORTH TESTING, and not just for completeness. A dead or expired session on a crew tablet
// mid-route is a routine condition, not an edge case: the cookie lasts 30 days and a tablet gets
// wiped, reset, or handed to a new hire. What the screen does at that moment — offer a way back
// in, keep the queued work, and say nothing about the permission model — is designed behaviour.

const PROPERTY_URL = `/properties/${propertyId('hollen-ridgeway')}`
const FIELD_URL = '/today'

test.describe('denied state (no session)', () => {
  test('the crew screen offers a way back in rather than an error', async ({ page }) => {
    // The PROXY now redirects an unauthenticated request to /sign-in (src/proxy.ts, live since
    // IS_AUTH_WIRED was removed in TURF-021), so navigating to /today signed out lands on the
    // sign-in page. That IS the "way back in", and it is a better outcome than the panel.
    await page.goto(FIELD_URL)
    await expect(page).toHaveURL(/\/sign-in\?next=%2Ftoday/)

    // A real form, not an error page — and it clears the field touch floor, because this is the
    // screen a crew member with a dead session actually has to use, in gloves.
    await expect(page.getByLabel('Email')).toBeVisible()
    const submit = await page.getByRole('button', { name: 'Sign in' }).boundingBox()
    expect(submit?.height ?? 0).toBeGreaterThanOrEqual(64)

    // Crucially: no visit data leaked to an unauthenticated visitor.
    await expect(page.getByText(/Gate code/i)).toHaveCount(0)
  })

  test('the office record leaks nothing to an unauthenticated visitor', async ({ page }) => {
    await page.goto(PROPERTY_URL)
    await expect(page).toHaveURL(/\/sign-in/)

    // The address is the sensitive asset on that record — a landscaping database is a list of
    // houses and how to get in (docs/security-baseline.md). None of it may reach this screen,
    // including through the <title>, which generateMetadata deliberately keeps generic.
    const body = await page.locator('body').innerText()
    expect(body).not.toMatch(/Kestrel Ridge|Hollen/i)
    await expect(page).not.toHaveTitle(/Kestrel Ridge/i)

    // And the denial must not name the required role or permission — that maps the permission
    // model for an attacker (src/lib/auth/errors.ts).
    expect(body).not.toMatch(/office role|property:read|permission/i)
  })

  test('the designed denied PANEL still renders when the proxy is bypassed', async ({ page }) => {
    // The proxy is navigation shaping, NOT the security boundary (docs/security-baseline.md § 2):
    // it only checks that a cookie is PRESENT. Sending a garbage cookie walks straight past it and
    // reaches the page, whose own `requirePermission` denies — which is the layer that actually
    // protects the data, and the one that renders the panel.
    //
    // So this test is the real proof that the guard, not the redirect, is what denies. It is also
    // the only way to see the panel now that the proxy intercepts first.
    // THE COOKIE NAME IS ENVIRONMENT-DEPENDENT, AND THAT IS WHY THIS TEST BROKE (TURF-046).
    //
    // `src/auth/config.ts:13` uses `'turfops_session'` in dev and `'__Host-turfops_session'` when
    // `NODE_ENV === 'production'` — the `__Host-` prefix pins the cookie to one exact host and is what
    // stops a preview deploy or a marketing subdomain setting a session.
    //
    // This test hardcoded the DEV name, so it only ever passed because the suite was secretly running
    // against `next dev` (the webServer config said it built, but `reuseExistingServer` was adopting a
    // stray dev server on :3000). The first thing to surface when the suite genuinely moved to
    // `next build && next start` was this assertion, redirecting to `/sign-in?next=%2Ftoday` — the
    // exact opposite of what it claims to prove.
    //
    // IMPORTING THE CONSTANT DOES NOT FIX IT, and that is worth recording so nobody retries it: the
    // Playwright process has no `NODE_ENV`, so the import evaluates to the DEV name while the server
    // under test uses the production one. Two processes, two answers, same constant.
    //
    // So the name is written out, matched to the server this suite now starts. It cannot drift
    // silently — if `SESSION_COOKIE_NAME` changes, this test fails loudly, which is the behaviour we
    // want from a security-boundary claim.
    await page.context().addCookies([
      {
        name: '__Host-turfops_session',
        value: 'not-a-valid-signed-token',
        // `__Host-` REQUIRES Secure, so the URL must be https even though the server is plain http on
        // localhost. Playwright sets the cookie in the browser jar regardless of the scheme actually
        // served, and Chromium treats localhost as a secure context — which is the only reason a
        // `__Host-` cookie is settable here at all.
        url: 'https://localhost:3000',
      },
    ])

    const response = await page.goto(FIELD_URL)

    // A denial is an expected outcome, not a server fault: a 200 with a designed screen, never a
    // 500 or a framework error page.
    expect(response?.status()).toBe(200)
    await expect(page).toHaveURL(/\/today/)

    await expect(page.getByText('You’re signed out')).toBeVisible()

    // The crew's queued work is on the device; saying so is the difference between a crew that
    // carries on and one that starts writing times on their hand.
    await expect(page.getByText(/queued work stays on this device/i)).toBeVisible()

    // 64px: it is the only control on the screen and it is tapped in gloves.
    const signIn = page.getByRole('link', { name: /sign in/i })
    const box = await signIn.boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(64)

    // The panel's link is the one route out, so it must actually reach the form.
    await signIn.click()
    await expect(page.getByLabel('Email')).toBeVisible()

    await expect(page.getByText(/Gate code/i)).toHaveCount(0)
  })
})
