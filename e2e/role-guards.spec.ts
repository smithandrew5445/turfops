import { expect, test } from './fixtures'
import { usesSeededDay } from './seeded-day-lock'
import { ROLE_HOME } from '../src/lib/auth/route-policy'

// ROLE GUARDS AT THE LAYOUT LEVEL (TURF-041) — a crew session must not see office chrome.
//
// THE BUG THIS GUARDS. In production, a crew session at /board got a 200 with the full office nav
// rendered and a page saying "You're signed out" — while demonstrably signed in. `routeAccessFor`
// returned 'redirect' but nothing consumed it: the proxy (src/proxy.ts) only checks cookie
// presence, and the requireRole calls its comment pointed to were TODOs in both layouts.
//
// No data leaked (verified: zero addresses or names in the crew payload) — this was a credibility
// defect, not a security one. But it is the same defect class as TURF-018: a policy function whose
// return value nothing consumed. The meta-note from the launch-readiness review: "nothing currently
// asserts that a crew session actually lands somewhere else."
//
// THIS TEST ASSERTS THE REDIRECT, NOT THE DENIAL PANEL. The office layout now calls
// `requireRole('office')` and redirects crew to ROLE_HOME.crew before rendering any chrome. A crew
// session should never reach the EmptyState fallback — the layout redirect is the primary
// mechanism. The panel is defence-in-depth for a bypassed proxy, already tested in
// denied-state.spec.ts.

test.describe('office layout role guard', () => {
  test('redirects a crew session to /today instead of rendering office chrome', async ({
    page,
    isMobile,
    storageState,
  }) => {
    // This test needs the CREW session (field-mobile project). The desktop/office-desktop project
    // would pass by accident because office IS allowed.
    test.skip(!isMobile, 'needs the crew session from field-mobile, not office-desktop')

    // Attempt to reach an office route. /board is the office home, so it is the most likely entry
    // point for a confused or curious crew member.
    await page.goto('/board')

    // Should have been redirected to the crew home, never reached /board at all. The assertion is
    // ROLE_HOME.crew rather than a literal "/today" so the test survives a future route rename.
    await expect(page).toHaveURL(ROLE_HOME.crew)

    // Crew screen elements present — the redirect landed on a real page, not a 404 and not an
    // empty shell. Asserted on the stop counter rather than a heading: /today deliberately has no
    // h1 in its banner (it is a dense row of paragraphs sized for a gloved thumb), so a heading
    // locator here fails for a reason that has nothing to do with the guard.
    await expect(page.getByText(/Stop \d+ of \d+/)).toBeVisible()
    await expect(page.getByRole('link', { name: /Skip to current stop/i })).toBeAttached()

    // Office nav ABSENT — the crew session must not have seen office chrome at all, not even for
    // a frame before the redirect. Checking for the absence of multiple nav items makes this
    // robust to one of them appearing in a crew context legitimately.
    const body = await page.locator('body').innerText()
    expect(body).not.toMatch(/Properties/)
    expect(body).not.toMatch(/Customers/)
    expect(body).not.toMatch(/Board/)

    // The false "You're signed out" title ABSENT — the denial panel should not render when the
    // layout redirects first. If this appears, the redirect failed and the crew saw the panel
    // instead, which is the bug this test exists to prevent.
    expect(body).not.toMatch(/Not available for your role/)
    expect(body).not.toMatch(/You.*signed out/i)
  })

  test('office sessions still reach the board', async ({ page, isMobile }) => {
    // The inverse: an office session must NOT be redirected. This is the desktop project, which
    // holds the office session.
    test.skip(isMobile, 'office layout test — desktop/office session only')

    await page.goto('/board')

    // Still on /board, not redirected away.
    await expect(page).toHaveURL(/\/board/)

    // Office chrome present.
    await expect(page.getByRole('heading', { level: 1, name: 'The board' })).toBeVisible()
    const nav = await page.locator('nav').innerText()
    expect(nav).toMatch(/Properties/)
    expect(nav).toMatch(/Customers/)

    // No denial panel — the office session is allowed.
    const body = await page.locator('body').innerText()
    expect(body).not.toMatch(/Not available for your role/)
    expect(body).not.toMatch(/You.*signed out/i)
  })

  test('crew sessions also redirected from other office routes', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'needs the crew session from field-mobile')

    // Not just /board — every route under (office)/ inherits the guard from the layout. Testing
    // three routes rather than all ~15 is sufficient: the mechanism is the layout, and if one
    // bypasses it the others would too.
    const officeRoutes = ['/customers', '/properties', '/equipment']

    for (const route of officeRoutes) {
      await page.goto(route)
      // All redirect to the crew home.
      await expect(page).toHaveURL(ROLE_HOME.crew)
      // None render office chrome.
      const body = await page.locator('body').innerText()
      expect(body).not.toMatch(/Properties.*Customers/)
    }
  })
})

test.describe('field layout role guard', () => {
  // TAKES THE SEEDED-DAY LOCK because these assertions depend on today's route having a current stop.
  // Three specs now drive that stop to `complete` in other workers; a reader running mid-mutation sees
  // the empty state and fails on something that is behaving correctly. See e2e/seeded-day-lock.ts.
  usesSeededDay(test)

  test('does NOT redirect office sessions from /today', async ({ page, isMobile }) => {
    // The field layout has NO role guard (TURF-041 ruling): office is deliberately allowed on
    // /today because "a working owner runs a route" (route-policy.ts). This test confirms that
    // policy is still true — an office session must reach the crew screen, not be redirected away.
    test.skip(isMobile, 'office session test — desktop only')

    await page.goto('/today')

    // Still on /today, not redirected to /board.
    await expect(page).toHaveURL(/\/today/)

    // Field screen elements present — this is the crew app, even though the session is office.
    await expect(page.getByRole('heading', { name: /stops|today/i })).toBeVisible()

    // No denial or error — office is allowed here.
    const body = await page.locator('body').innerText()
    expect(body).not.toMatch(/Not available/)
    expect(body).not.toMatch(/signed out/i)

    // AND THERE IS A WAY BACK OUT. The field layout ships no nav, and TURF-041 deleted the one
    // outbound link on this screen because it pointed at an office route crew may not read — which
    // left an owner who opened their own route on the browser back button, and a home-screen PWA has
    // no browser chrome to go back with.
    const officeLink = page.getByRole('link', { name: /^Office$/ })
    await expect(officeLink).toBeVisible()
    await expect(officeLink).toHaveAttribute('href', ROLE_HOME.office)

    // It goes where it says. Asserted by following it, because a link that renders and 404s or
    // bounces is the dead-affordance failure this screen's comments keep naming.
    await officeLink.click()
    await expect(page).toHaveURL(new RegExp(ROLE_HOME.office))
  })

  test('the office link is ABSENT for a crew session', async ({ page, isMobile }) => {
    // THE POINT OF THE ROLE GATE, and the reason it is a test rather than a comment. Crew lacks
    // `visit:read:all`, so /board redirects them straight back to /today — rendering this link for
    // crew would be a button that appears to work and does nothing, on the screen whose other
    // buttons record liability timestamps. Crew has nowhere else to be; they get nothing.
    test.skip(!isMobile, 'needs the crew session from field-mobile')

    await page.goto('/today')

    // WAIT ON THE SHELL, NOT ON THE ROUTE'S SHAPE. This asserted `Stop \d+ of \d+` first, which made
    // the test depend on the seeded day having a current stop — and `crew-size.spec.ts` and
    // `offline-queue.spec.ts` legitimately drive that stop to `complete` while they run, at which
    // point /today shows its empty state and this failed on a precondition that has nothing to do with
    // role gating. My own test, flaking for the exact reason this ticket is about (TURF-046).
    //
    // The skip-link is in the field LAYOUT, so it is present whether or not there is work today, which
    // makes it the right thing to wait on: it proves the crew shell rendered without asserting
    // anything about the day.
    await expect(page.getByRole('link', { name: /Skip to current stop/i })).toBeAttached()

    // THE ASSERTION, which holds in every route state: crew never gets the office link. Scoped to the
    // page rather than the header so a future placement change does not silently stop checking.
    await expect(page.getByRole('link', { name: /^Office$/ })).toHaveCount(0)
  })
})
