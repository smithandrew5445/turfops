import { expect, test } from '@playwright/test'

// End-to-end coverage for the two Slice 1 screens.
//
// WHY MOST OF THIS FILE IS CURRENTLY SKIPPED, AND WHY THAT IS NOT A CLIMBDOWN
// Both pages are now wired to the real query seam and authorize before reading. The session
// provider is still `denyAllSessionProvider` (src/auth/session-provider.ts), so every guard
// denies and both screens render their DENIED state. There is also no seeded database to read.
//
// Populated-state assertions therefore cannot pass, and the two dishonest ways to make them
// green — reaching around the guard, or asserting against placeholder data the pages no longer
// use — would both test a code path that does not ship. They are kept, `test.fixme`d, with the
// exact unblocking condition named: a test that passes for the wrong reason is worse than one
// that is visibly pending (docs/standards.md § Testing).
//
// What DOES run today: the denied state on both screens, which is what a real user hits.

const PROPERTY_URL = '/properties/412-ridgeway'
const FIELD_URL = '/today'

// --------------------------------------------------------------------------------------
// RUNNING NOW — the denied state is the real, current behaviour of both screens.
// --------------------------------------------------------------------------------------

test.describe('denied state (denyAllSessionProvider)', () => {
  test('the crew screen offers a way back in rather than an error', async ({ page }) => {
    const response = await page.goto(FIELD_URL)

    // A denial is an expected outcome, not a server fault: it must be a 200 with a designed
    // screen, never a 500 or a framework error page.
    expect(response?.status()).toBe(200)

    await expect(page.getByText('You’re signed out')).toBeVisible()
    await expect(page.getByRole('link', { name: /sign in/i })).toBeVisible()

    // The crew's queued work is on the device; saying so is the difference between a crew that
    // carries on and one that starts writing times on their hand.
    await expect(page.getByText(/queued work stays on this device/i)).toBeVisible()

    // Crucially: no visit data leaked into the denied render.
    await expect(page.getByText(/Gate code/i)).toHaveCount(0)
  })

  test('the office record offers a way back in rather than an error', async ({ page }) => {
    const response = await page.goto(PROPERTY_URL)
    expect(response?.status()).toBe(200)

    await expect(page.getByText('You’re signed out')).toBeVisible()
    await expect(page.getByRole('link', { name: /sign in/i })).toBeVisible()

    // The denial message must not name the required role or permission — that maps the
    // permission model for an attacker (src/lib/auth/errors.ts).
    const body = await page.locator('body').innerText()
    expect(body).not.toMatch(/office role|property:read|permission/i)
  })

  test('the sign-in affordance clears the field touch floor', async ({ page }) => {
    await page.goto(FIELD_URL)
    const signIn = page.getByRole('link', { name: /sign in/i })
    const box = await signIn.boundingBox()
    // 64px: it is the only control on the screen and it is tapped in gloves.
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(64)
  })
})

// --------------------------------------------------------------------------------------
// PENDING — unblock by installing a real session provider (TURF-011) plus demo seed
// (TURF-012). Every assertion below was verified passing against the placeholder data
// before the pages were wired to the query seam; they are the regression net for the
// three wireframe corrections and the no-pricing rule.
// --------------------------------------------------------------------------------------

test.describe('office property record (populated)', () => {
  test.fixme(
    true,
    'needs an authenticated office session (TURF-011) and seeded data (TURF-012); the page currently renders its denied state',
  )
  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) < 1000,
    'office record is desktop-only',
  )

  test('renders the record with the three wireframe corrections applied', async ({ page }) => {
    await page.goto(PROPERTY_URL)

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('1418 Kestrel Ridge Ln')

    // CORRECTION 1: drive time is route-dependent and must NOT appear as a property attribute.
    await expect(page.getByText(/drive time/i)).toHaveCount(0)
    await expect(page.getByText(/from prior/i)).toHaveCount(0)

    // CORRECTION 2: labelled an estimate, with average actual and its sample size beside it.
    await expect(page.getByText('Est. service time')).toBeVisible()
    await expect(page.getByText(/Avg actual/)).toBeVisible()
    await expect(page.getByText(/last \d+ visits?/)).toBeVisible()

    // CORRECTION 3: the snow visit carries a materials line. Conditional — the mowing visit
    // must NOT have one, which is what stops an empty "Materials: —" on every row.
    const snowEntry = page.getByRole('listitem').filter({ hasText: 'Snow' })
    await expect(snowEntry.getByText(/Materials:/)).toBeVisible()
    const mowEntry = page.getByRole('listitem').filter({ hasText: /Mowing.*completed/ })
    await expect(mowEntry.getByText(/Materials:/)).toHaveCount(0)
  })

  test('the skipped visit shows its reason, billing status, and reschedule chain', async ({
    page,
  }) => {
    await page.goto(PROPERTY_URL)
    const skipped = page.getByRole('listitem').filter({ hasText: /Mowing.*skipped/ })
    await expect(skipped.getByText(/Reason:/)).toBeVisible()
    await expect(skipped.getByText(/rain/)).toBeVisible()
    await expect(skipped.getByText(/Not billed/)).toBeVisible()
    // A link, not a bare date, so the rain-delay chain is traceable (CORRECTION 5).
    await expect(skipped.getByRole('link')).toBeVisible()
  })

  test('standing crew notes surface the high-stakes flags', async ({ page }) => {
    await page.goto(PROPERTY_URL)
    const notes = page.getByRole('region', { name: /Crew notes/i })
    await expect(notes.getByText(/gate|code/i).first()).toBeVisible()
    await expect(notes.getByText(/NO SALT/i).first()).toBeVisible()
  })
})

test.describe('field today screen (populated)', () => {
  test.fixme(
    true,
    'needs an authenticated crew session (TURF-011) and seeded data (TURF-012); the page currently renders its denied state',
  )

  test('shows the current stop, standing notes, and the offline queue state', async ({ page }) => {
    await page.goto(FIELD_URL)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    // CORRECTION 2 on the crew side: the estimate is labelled as one.
    await expect(page.getByText(/est\./)).toBeVisible()
  })

  test('NO pricing is present anywhere in the crew view', async ({ page }) => {
    await page.goto(FIELD_URL)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

    // innerText, not textContent: textContent includes <script> contents, and Next's dev-mode
    // bootstrap contains "$RT=performance.now()" which trips a naive currency regex.
    const visibleText = await page.locator('body').innerText()
    expect(visibleText).not.toMatch(/\$\s?\d/)
    expect(visibleText).not.toMatch(/revenue|invoice|per visit rate/i)
  })

  test('every interactive control clears the 48px touch floor', async ({ page }) => {
    await page.goto(FIELD_URL)
    await expect(page.getByRole('button', { name: 'Complete' })).toBeVisible()

    // Scoped to the field shell: `next dev` injects its own 32px dev-tools button into <body>,
    // and measuring Next's overlay would fail a check about OUR UI.
    const app = page.locator('.scheme-field')
    const controls = app.locator('button:visible, a:visible, input[type="checkbox"]:visible')
    const count = await controls.count()
    expect(count).toBeGreaterThan(10)

    for (let i = 0; i < count; i += 1) {
      const control = controls.nth(i)
      const box = await control.boundingBox()
      if (box === null) continue

      const isCheckbox = (await control.evaluate((el) => el.tagName)) === 'INPUT'
      if (isCheckbox) {
        const row = control.locator('xpath=ancestor::label[1]')
        const rowBox = await row.boundingBox()
        expect(rowBox?.height ?? 0, 'scope checkbox row').toBeGreaterThanOrEqual(48)
        continue
      }

      const text = ((await control.textContent()) ?? '').trim()
      if (text === 'Skip to current stop') continue

      // 48px is field-scout's floor, asserted hard: a 40px button that ships is a button a
      // gloved hand misses. Height is the axis that matters — a route stop is full-width.
      expect(box.height, `control "${text}" is under the 48px touch floor`).toBeGreaterThanOrEqual(48)
    }
  })

  test('Navigate is a 64px target, matching Complete', async ({ page }) => {
    await page.goto(FIELD_URL)
    // field-scout FINDING 2: Navigate fires at every stop, often in winter gloves, so it gets
    // the same target as the action that closes the visit — not the 56px step.
    const navigate = page.getByRole('link', { name: /Navigate/ }).first()
    const box = await navigate.boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(64)
  })

  test('no inert control is presented as available', async ({ page }) => {
    await page.goto(FIELD_URL)

    // field-scout FINDINGS 4 and 5. Pause and Voice note are REMOVED — an enabled control that
    // silently does nothing corrupts job costing (Pause) or destroys an evidence trail (Photo).
    await expect(page.getByRole('button', { name: /^Pause$/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Voice/i })).toHaveCount(0)

    // Photo remains visible because TURF-005 is committed scope, but it must be disabled and
    // must say so, so nobody trusts it with a damage-claim photo.
    const photo = page.getByRole('button', { name: /Photo/i })
    await expect(photo).toBeDisabled()
    await expect(page.getByText(/Photo capture isn’t ready/i)).toBeVisible()
  })

  test('skip asks for an enumerated reason before it saves', async ({ page }) => {
    await page.goto(FIELD_URL)
    await page.getByRole('button', { name: 'Skip' }).click()

    const dialog = page.getByRole('dialog', { name: /Why are you skipping/i })
    await expect(dialog).toBeVisible()
    // Reasons are an enumeration so they can be reported on — free text cannot be grouped.
    await expect(dialog.getByRole('button', { name: 'Rain' })).toBeVisible()
    await expect(dialog.getByRole('button', { name: /Below trigger depth/ })).toBeVisible()

    await dialog.getByRole('button', { name: 'Cancel skip' }).click()
    await expect(dialog).toBeHidden()
  })

  test('note presets toggle without typing and report their state', async ({ page }) => {
    await page.goto(FIELD_URL)
    const preset = page.getByRole('button', { name: 'Turf issue' })
    await expect(preset).toHaveAttribute('aria-pressed', 'false')
    await preset.click()
    await expect(preset).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText(/1 note added to this visit/)).toBeVisible()
  })
})

// The tablet is HANDHELD, so BOTH orientations must work — neither is a degraded fallback.
test.describe('field tablet, both orientations (populated)', () => {
  test.fixme(
    true,
    'needs an authenticated crew session (TURF-011) and seeded data (TURF-012); the page currently renders its denied state',
  )

  test('landscape pins the route pane and keeps actions bottom-fixed', async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 820 })
    await page.goto(FIELD_URL)

    await expect(page.getByRole('navigation', { name: /Today’s route/i })).toBeVisible()
    // The Route button is redundant when the pane is already on screen.
    await expect(page.getByRole('button', { name: /^Route$/ })).toBeHidden()

    const box = await page.getByRole('button', { name: 'Complete' }).boundingBox()
    expect(box?.y ?? 0).toBeGreaterThan(820 * 0.66)
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(64)
  })

  test('portrait reaches the FULL route through the Route toggle', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 })
    await page.goto(FIELD_URL)

    // The pane is gone in portrait...
    await expect(page.getByRole('navigation', { name: /Today’s route/i })).toBeHidden()
    // ...so "Up next" covers the immediate stops...
    await expect(page.getByRole('navigation', { name: /Up next/i })).toBeVisible()

    // ...and the Route toggle must expose EVERY stop, including one further down the route than
    // "Up next" shows. This is field-scout FINDING 6: without it, a crew at stop 3 cannot see
    // stop 7 and concludes it was dropped.
    const toggle = page.getByRole('button', { name: /^Route$/ })
    await expect(toggle).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')

    const sheet = page.getByRole('navigation', { name: /All stops today/i })
    await expect(sheet).toBeVisible()
    // A stop beyond the "Up next" window is now reachable.
    await expect(sheet.getByRole('link').nth(6)).toBeVisible()

    // Escape closes it and focus returns to the trigger — keyboard and switch users included.
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()
  })
})
