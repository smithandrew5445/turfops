import { expect, test } from '@playwright/test'

import { ROLE_HOME } from '../src/lib/auth/route-policy'
import { CREDENTIALS } from './sign-in'

// THE SIGN-IN PAGE (TURF-021), signed out. Runs in its own Playwright project with no
// `storageState`, because /sign-in redirects an already-authenticated visitor to their role home
// — inside the authenticated projects these specs would never reach the page under test.
//
// SERIAL, and that is load-bearing rather than tidy. Sign-in is capped at 3 attempts per 10
// seconds per IP (docs/security-baseline.md § 3a) and the limiter counts successes. Two of these
// tests running in parallel would poison each other's window, and the failure would look like a
// broken form rather than a shared counter.

test.describe.configure({ mode: 'serial' })

// The rate-limit spec makes four sequential submits, each a full form round trip. Comfortably
// inside this; the default 30s was not.
test.setTimeout(60_000)

const SIGN_IN_URL = '/sign-in'

// EACH TEST GETS ITS OWN CLIENT IP, so no test can spend another's rate-limit attempts.
//
// The limiter keys on IP + path (`createRateLimitKey`, @better-auth/core/dist/utils/ip.mjs), and
// sign-in allows 3 attempts per 10 seconds. Everything in this file shares one loopback address by
// default, so the specs were spending each other's budget: the `setup` project signs in twice
// before this file even starts, the rate-limit spec deliberately burns four, and the
// account-oracle spec needs two. Measured symptom, twice: a `waitForURL` that never resolved,
// which reads as a broken redirect rather than an exhausted counter.
//
// The two obvious fixes are both worse. Sleeping out the window is a guess about when the window
// opened — it changes whenever a spec is added or reordered, and it made the suite minutes slower
// while still being flaky. Disabling the limiter for tests would delete a production security
// control to make the suite green, which is the wrong direction entirely.
//
// A distinct `x-forwarded-for` per test gives each one a private counter against the REAL limiter.
// `getIP` trusts a single-value header when no `trustedProxies` are configured, and the sign-in
// Action forwards the header through to the library (src/actions/sign-in.ts). Nothing about
// production changes: a real deployment sits behind a proxy that overwrites this header, and the
// limiter is still fully exercised — the rate-limit spec below proves it still denies.
let ipCounter = 0

test.beforeEach(async ({ page }) => {
  ipCounter += 1
  // 203.0.113.x — TEST-NET-3 (RFC 5737), reserved for documentation and never routable.
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': `203.0.113.${ipCounter}` })
})

test.describe('sign-in page', () => {
  test('signs a crew member in and lands on their route with real work on it', async ({ page }) => {
    await page.goto(SIGN_IN_URL)

    await page.getByLabel('Email').fill(CREDENTIALS.crew.email)
    await page.getByLabel('Password').fill(CREDENTIALS.crew.password)
    await page.getByRole('button', { name: 'Sign in' }).click()

    // ROLE_HOME, not a hardcoded path in the app — but asserted concretely here, because "the
    // redirect goes wherever the map says" would pass against a map pointing at a 404. That was
    // a real bug: ROLE_HOME once pointed at /dashboard and /field, neither of which existed.
    await page.waitForURL('**/today')

    // THE WHOLE POINT OF THE TICKET: the denied state is gone and real seeded data is on screen.
    await expect(page.getByText('You’re signed out')).toHaveCount(0)
    await expect(page.getByText(/Stop \d+ of \d+/)).toBeVisible()

    // A stop that only exists in the seed, so this cannot pass against placeholder data.
    //
    // Matched as a HEADING rather than by text. The address appears twice — once in the route pane
    // (hidden at this viewport) and once as the current job's heading — and `getByText(...).first()`
    // resolved the hidden pane copy, failing on a screen that was rendering correctly. The heading
    // is also the more meaningful assertion: it means the crew's CURRENT stop loaded, not merely
    // that the string is somewhere in the document.
    await expect(page.getByRole('heading', { name: '2207 Birch Hollow Way' })).toBeVisible()

    // Crew must never see money, and a fresh session is exactly when a redaction bug would show.
    const visible = await page.locator('body').innerText()
    expect(visible).not.toMatch(/\$\s?\d/)
  })

  test('signs the office in and sends it to ROLE_HOME', async ({ page }) => {
    await page.goto(SIGN_IN_URL)

    await page.getByLabel('Email').fill(CREDENTIALS.office.email)
    await page.getByLabel('Password').fill(CREDENTIALS.office.password)
    await page.getByRole('button', { name: 'Sign in' }).click()

    // THE CONSCIOUS EDIT THIS LINE ASKED FOR. Office used to land on /today — a CREW screen —
    // because no office landing page existed. TURF-023 built one, so ROLE_HOME.office is '/board'
    // and this is the assertion that says so.
    await page.waitForURL('**/board')
    await expect(page.getByText('You’re signed out')).toHaveCount(0)

    // THE REASON THE OFFICE HOME MOVED, asserted rather than described. /today strips money
    // server-side by design (ADR-0013), so an office user landing there could not see the numbers
    // their own role exists to read. A money amount on screen is the proof they landed somewhere
    // that shows them.
    await expect(page.getByRole('heading', { level: 1, name: 'The board' })).toBeVisible()
    const visible = await page.locator('body').innerText()
    expect(visible).toMatch(/\$\s?\d/)
  })

  test('an already-authenticated visitor is redirected off the form', async ({ page }) => {
    await page.goto(SIGN_IN_URL)
    await page.getByLabel('Email').fill(CREDENTIALS.office.email)
    await page.getByLabel('Password').fill(CREDENTIALS.office.password)
    await page.getByRole('button', { name: 'Sign in' }).click()
    // An OFFICE session, so the target is ROLE_HOME.office — '/board' since TURF-023.
    await page.waitForURL('**/board')

    // Going back to /sign-in with a live session is a dead end — the page must bounce, and it must
    // bounce to the role's own home rather than to a fixed path.
    await page.goto(SIGN_IN_URL)
    await page.waitForURL('**/board')
  })

  test('a wrong password and an unknown email give the SAME message', async ({ page }) => {
    // The account-oracle test. Two different failures must be indistinguishable, or the form
    // tells an attacker which addresses are worth stuffing (docs/security-baseline.md).
    await page.goto(SIGN_IN_URL)
    await page.getByLabel('Email').fill(CREDENTIALS.office.email)
    await page.getByLabel('Password').fill('definitely-not-the-password')
    await page.getByRole('button', { name: 'Sign in' }).click()

    const errorRegion = page.locator('#sign-in-error')
    await expect(errorRegion).toContainText(/don’t match an account/i)
    const wrongPassword = (await errorRegion.innerText()).trim()

    // Still on the form, and the typed email survived — retyping an address in gloves is the
    // fastest way to a second failed attempt.
    await expect(page).toHaveURL(/\/sign-in/)
    await expect(page.getByLabel('Email')).toHaveValue(CREDENTIALS.office.email)

    await page.goto(SIGN_IN_URL)
    await page.getByLabel('Email').fill('definitely-nobody@turfops.example')
    await page.getByLabel('Password').fill('definitely-not-the-password')
    await page.getByRole('button', { name: 'Sign in' }).click()

    await expect(errorRegion).toContainText(/don’t match an account/i)
    const unknownEmail = (await errorRegion.innerText()).trim()

    // Byte-for-byte, not merely "both look like errors".
    expect(unknownEmail).toBe(wrongPassword)

    // And neither message may name which half was wrong, or whether the account exists.
    expect(unknownEmail).not.toMatch(/password is|no account|not found|unknown|no such|exists/i)
  })

  test('the form is operable by keyboard alone and submits on Enter', async ({ page }) => {
    await page.goto(SIGN_IN_URL)

    // No click anywhere in this test. A crew tablet has a Bluetooth keyboard in the truck, and a
    // keyboard-only path is a WCAG requirement regardless.
    //
    // Wait for the submit to be interactive before typing. `focus()` and `keyboard.type()` do not
    // auto-wait the way `fill()` does, so on a cold compile they fired into a page React had not
    // hydrated and both fields stayed empty — the form then submitted nothing and never navigated.
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled()

    await page.getByLabel('Email').focus()
    await page.keyboard.type(CREDENTIALS.crew.email)
    await page.keyboard.press('Tab')

    // Tab must land on the password field: if the DOM order or a stray tabindex changes, this is
    // the assertion that catches it rather than the typing silently going nowhere.
    await expect(page.getByLabel('Password')).toBeFocused()
    await page.keyboard.type(CREDENTIALS.crew.password)

    // Both values actually landed before Enter is pressed.
    await expect(page.getByLabel('Email')).toHaveValue(CREDENTIALS.crew.email)
    await expect(page.getByLabel('Password')).toHaveValue(CREDENTIALS.crew.password)

    // Enter from inside the field, with no keydown handler in the app — this is the browser's
    // native form submit, and the test exists so nobody "improves" the form by breaking it.
    await page.keyboard.press('Enter')

    await page.waitForURL('**/today')
  })

  test('labels, autocomplete and the error region are wired for assistive tech', async ({
    page,
  }) => {
    await page.goto(SIGN_IN_URL)

    // Real <label for>, not a placeholder standing in for one: getByLabel resolves through the
    // accessibility tree, so this failing means a screen reader announces the field unnamed.
    const email = page.getByLabel('Email')
    const password = page.getByLabel('Password')

    await expect(email).toHaveAttribute('type', 'email')
    await expect(email).toHaveAttribute('autocomplete', 'email')
    await expect(password).toHaveAttribute('type', 'password')
    // `current-password`, not `new-password` — the wrong token makes a password manager offer to
    // generate a password instead of filling the saved one.
    await expect(password).toHaveAttribute('autocomplete', 'current-password')

    // The live region must be in the DOM BEFORE it has content. A region inserted at the same
    // moment its text appears is frequently never announced.
    const errorRegion = page.locator('#sign-in-error')
    await expect(errorRegion).toHaveAttribute('role', 'alert')
    await expect(errorRegion).toHaveAttribute('aria-live', 'assertive')
    await expect(errorRegion).toBeEmpty()
  })

  test('every control clears the 48px field touch floor', async ({ page }) => {
    await page.goto(SIGN_IN_URL)

    // Wait for the form to be interactive before measuring. `count()` does not auto-wait, so
    // asserting straight after `goto` counted the page mid-hydration and found one control.
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled()

    // This page is used at 4am in gloves, so it is held to the field floor rather than a desktop
    // one. Scoped to our shell: `next dev` injects its own 32px dev-tools button into <body>.
    const app = page.locator('.scheme-field')
    const controls = app.locator('input:visible, button:visible, a:visible')
    const count = await controls.count()

    // Two inputs and a submit at minimum — a count of 1 means the page had not hydrated, and the
    // per-control loop below would then vacuously pass.
    expect(count).toBeGreaterThanOrEqual(3)

    for (let i = 0; i < count; i += 1) {
      const control = controls.nth(i)
      const box = await control.boundingBox()
      if (box === null) continue

      const text = ((await control.textContent()) ?? '').trim()
      if (text === 'Skip to content') continue

      expect(box.height, `control "${text}" is under the 48px touch floor`).toBeGreaterThanOrEqual(
        48,
      )
    }

    // The submit gets 64px, not 48: it is the one committing action on the screen, matching the
    // weight "Complete" carries in the field action bar.
    const submit = await page.getByRole('button', { name: 'Sign in' }).boundingBox()
    expect(submit?.height ?? 0).toBeGreaterThanOrEqual(64)
  })

  test('no password, token or session id is ever rendered or put in a URL', async ({ page }) => {
    await page.goto(SIGN_IN_URL)

    await page.getByLabel('Email').fill(CREDENTIALS.office.email)
    await page.getByLabel('Password').fill(CREDENTIALS.office.password)
    await page.getByRole('button', { name: 'Sign in' }).click()

    // Derived from ROLE_HOME, not hardcoded. This signs in as OFFICE, so it waited for '**/today'
    // and broke the moment the office home became '/board' (TURF-023) — a security assertion
    // failing on a routing change it does not care about. What this test actually needs is "the
    // page we landed on after a real sign-in", whatever that path is; the destination is this
    // spec's incidental detail and route-policy.test.ts is where the target is pinned.
    await page.waitForURL(`**${ROLE_HOME.office}`)

    // The API's 200 body carries the raw session token. The Action discards it without reading it,
    // so it must appear nowhere in the delivered page — not in the RSC payload, not in a script.
    const html = await page.content()
    expect(html).not.toContain(CREDENTIALS.office.password)
    expect(html).not.toMatch(/"token"\s*:/)
    expect(html).not.toContain('turfops_session')

    // Nor in the URL: a credential in a query string is in the browser history, the server log,
    // and every Referer header the page sends.
    expect(page.url()).not.toContain(CREDENTIALS.office.password)
    expect(page.url()).not.toMatch(/token|session/i)
  })

  test('an open-redirect ?next= is refused', async ({ page }) => {
    // The proxy writes ?next= as an in-app path, but an attacker links here directly. A
    // protocol-relative URL is the classic bypass: the browser reads //evil.example as a host.
    await page.goto(`${SIGN_IN_URL}?next=//evil.example/phish`)

    await page.getByLabel('Email').fill(CREDENTIALS.office.email)
    await page.getByLabel('Password').fill(CREDENTIALS.office.password)
    await page.getByRole('button', { name: 'Sign in' }).click()

    // ROLE_HOME again rather than a literal — and here the drift was visible in the file, because
    // the comment below already said "landed on ROLE_HOME" while the assertion named '/today'. The
    // rejected ?next= must fall back to the role's real home, so reading it from the source is the
    // assertion; a hardcoded path only happened to agree with it.
    await page.waitForURL(`**${ROLE_HOME.office}`)
    // Landed on ROLE_HOME on OUR origin, not the attacker's host. Compared against baseURL rather
    // than against page.url() itself, which would be a tautology that passes on any host.
    const baseHost = new URL(test.info().project.use.baseURL ?? 'http://localhost:3000').host
    expect(new URL(page.url()).host).toBe(baseHost)
    expect(page.url()).not.toContain('evil.example')
  })

  test('a deep link is resumed after signing in', async ({ page }) => {
    // The proxy bounces an unauthenticated deep link to /sign-in?next=… and the form must honour
    // it, or every emailed link dumps the user on the wrong screen.
    await page.goto('/today')
    await expect(page).toHaveURL(/\/sign-in\?next=%2Ftoday/)

    await page.getByLabel('Email').fill(CREDENTIALS.crew.email)
    await page.getByLabel('Password').fill(CREDENTIALS.crew.password)
    await page.getByRole('button', { name: 'Sign in' }).click()

    await page.waitForURL('**/today')
    await expect(page.getByText('You’re signed out')).toHaveCount(0)
  })
  // LAST IN THE FILE ON PURPOSE. It is the only spec that deliberately drives the limiter into
  // its denying state, and `mode: 'serial'` means whatever runs after it inherits a spent window.
  // The `beforeEach` wait clears a window opened by three attempts; this test opens one with four
  // and leaves it denying, so the next spec's single 11s wait was not reliably enough — measured,
  // as an Enter-to-submit test timing out on a redirect that never came. Ordering it last is
  // cheaper and more honest than making every other test wait twice as long.
  test('the rate limit is explained in plain language, not as a raw 429', async ({ page }) => {
    await page.goto(SIGN_IN_URL)

    const message = page.locator('#sign-in-error')

    // 3 per 10s, so the fourth attempt is the limited one.
    //
    // Each attempt waits for the SUBMIT BUTTON to settle before the next one fills the fields.
    // Without that, the loop typed into inputs React was mid-re-render on, submitted a form whose
    // password field had just been cleared, and got "Enter your password." — a validation failure
    // that never reaches the API and so never spends a rate-limit attempt. The test then failed
    // having only made two real attempts.
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const submit = page.getByRole('button', { name: /Sign in|Signing in/ })

      await page.getByLabel('Email').fill(CREDENTIALS.office.email)
      await page.getByLabel('Password').fill('wrong-on-purpose')
      await expect(page.getByLabel('Password')).toHaveValue('wrong-on-purpose')

      await submit.click()

      // The pending state resolving is the signal the Action returned, and it is also the
      // disable-on-submit guard doing its job.
      await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled()
      await expect(message).not.toBeEmpty()
    }

    // An owner locked out at 4am needs to know it is TEMPORARY. "429" tells them the app is
    // broken and they should stop trying.
    await expect(message).toContainText(/too many sign-in attempts/i)
    await expect(message).toContainText(/clears on its own/i)

    // The raw status must not surface. `X-Retry-After` (the library's non-standard header name)
    // is rendered as seconds of plain English instead.
    await expect(message).not.toContainText('429')
    await expect(message).toContainText(/about \d+ seconds?/i)
  })
})
