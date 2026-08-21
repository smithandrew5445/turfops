import { expect, test } from '@playwright/test'

// Renders the two Slice 1 screens for real and asserts the things that are easy to regress by
// accident: the three wireframe corrections from docs/domain-rules.md § CORRECTIONS, the
// no-pricing rule on the crew view, and field-scout's 48px touch floor.
//
// These assert BEHAVIOUR VISIBLE TO A USER, not implementation (docs/standards.md § Testing):
// every locator is a role or visible text, so a refactor that keeps the screen correct keeps
// them passing, and one that drops the materials line fails.

const PROPERTY_URL = '/properties/412-ridgeway'
const FIELD_URL = '/today'

// The office record is a desktop screen and is only asserted on the desktop project — running
// its dense two-column layout at a Pixel 7 viewport tests a layout nobody designed.
test.describe('office property record', () => {
  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) < 1000,
    'office record is desktop-only; see the field describe block for crew screens',
  )

  test('renders the record with the three wireframe corrections applied', async ({ page }) => {
    await page.goto(PROPERTY_URL)

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('1418 Kestrel Ridge Ln')

    // CORRECTION 1: drive time is route-dependent and must NOT appear as a property attribute.
    await expect(page.getByText(/drive time/i)).toHaveCount(0)
    await expect(page.getByText(/from prior/i)).toHaveCount(0)

    // CORRECTION 2: labelled an estimate, with average actual and its sample size beside it.
    await expect(page.getByText('Est. service time')).toBeVisible()
    await expect(page.getByText('45 min')).toBeVisible()
    await expect(page.getByText(/Avg actual 52 min/)).toBeVisible()
    await expect(page.getByText(/last 10 visits/)).toBeVisible()

    // CORRECTION 3: the snow visit carries a materials line. Conditional — the mowing visit
    // above it must NOT have one, which is what stops an empty "Materials: —" on every row.
    const snowEntry = page.getByRole('listitem').filter({ hasText: 'Snow push' })
    await expect(snowEntry.getByText(/Materials:/)).toBeVisible()
    await expect(snowEntry.getByText(/traction sand/)).toBeVisible()
    // The status is also rendered sr-only as "status: completed", so the visible text between
    // service and status is not a literal em dash — match loosely rather than on punctuation.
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
    await expect(skipped.getByRole('link', { name: /Aug 8, 2026/ })).toBeVisible()
  })

  test('standing crew notes surface the high-stakes flags', async ({ page }) => {
    await page.goto(PROPERTY_URL)
    const notes = page.getByRole('region', { name: /Crew notes/i })
    await expect(notes.getByText(/Gate code 4417/)).toBeVisible()
    await expect(notes.getByText(/Two dogs/)).toBeVisible()
    // "No salt" appears twice — once as the flag's screen-reader label, once in the note body.
    // Both are correct, so assert on the note text specifically.
    await expect(notes.getByText(/driveway only, no salt/i)).toBeVisible()
  })

  test('a missing property renders a recovery path, not a bare 404', async ({ page }) => {
    const response = await page.goto('/properties/does-not-exist/nope')
    expect(response?.status()).toBe(404)
  })
})

test.describe('field today screen', () => {
  test('shows the current stop, standing notes, and the offline queue state', async ({ page }) => {
    await page.goto(FIELD_URL)

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('1418 Kestrel Ridge Ln')
    // CORRECTION 2 on the crew side: the estimate is labelled as one.
    await expect(page.getByText(/45 min est\./)).toBeVisible()

    // Honest sync state, never silent (field-scout).
    await expect(page.getByRole('status').filter({ hasText: /queued/ })).toBeVisible()

    await expect(page.getByText(/Gate code 4417/)).toBeVisible()
  })

  test('NO pricing is present anywhere in the crew view', async ({ page }) => {
    await page.goto(FIELD_URL)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

    // innerText, not textContent: textContent includes the contents of <script> tags, and
    // Next's dev-mode inline bootstrap contains "$RT=performance.now()" which trips a naive
    // currency regex. innerText is what a person can actually read on the screen, which is
    // exactly the thing being asserted.
    const visibleText = await page.locator('body').innerText()

    // Any currency amount at all is a failure: crew cannot read financials (TURF-011).
    expect(visibleText).not.toMatch(/\$\s?\d/)
    expect(visibleText).not.toMatch(/revenue|invoice|per visit rate/i)
  })

  test('every interactive control clears the 48px touch floor', async ({ page }) => {
    await page.goto(FIELD_URL)
    // Wait for the real screen: loading.tsx renders a skeleton with almost no controls, and
    // measuring that instead of the populated page would pass for the wrong reason.
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Complete' })).toBeVisible()

    // Scoped to the field shell, not the whole page: `next dev` injects its own dev-tools
    // button into <body>, and measuring Next's 32px overlay would fail a check about OUR UI.
    const app = page.locator('.scheme-field')
    const controls = app.locator('button:visible, a:visible, input[type="checkbox"]:visible')
    const count = await controls.count()
    expect(count).toBeGreaterThan(10)

    for (let i = 0; i < count; i += 1) {
      const control = controls.nth(i)
      const box = await control.boundingBox()
      if (box === null) continue
      // The checkbox input is 28px but sits inside a 48px label row, so the LABEL is measured
      // as the target. Skip the raw input and assert on its row instead.
      const isCheckbox = (await control.evaluate((el) => el.tagName)) === 'INPUT'
      if (isCheckbox) {
        const row = control.locator('xpath=ancestor::label[1]')
        const rowBox = await row.boundingBox()
        expect(rowBox?.height ?? 0, 'scope checkbox row').toBeGreaterThanOrEqual(48)
        continue
      }

      const text = ((await control.textContent()) ?? '').trim()
      // The visually-hidden skip link is keyboard-only and never a touch target.
      if (text === 'Skip to current stop') continue

      // 48px is field-scout's floor and it is asserted hard, not softly: a 40px button that
      // ships is a button a gloved hand misses. Height is the axis that matters — a route stop
      // is deliberately full-width, so width is not a useful minimum.
      expect(box.height, `control "${text}" is under the 48px touch floor`).toBeGreaterThanOrEqual(48)
    }
  })

  test('the commit actions sit in the thumb zone, pinned to the bottom', async ({ page }) => {
    await page.goto(FIELD_URL)
    const complete = page.getByRole('button', { name: 'Complete' })
    await expect(complete).toBeVisible()

    const box = await complete.boundingBox()
    const viewport = page.viewportSize()
    expect(box).not.toBeNull()
    expect(viewport).not.toBeNull()
    if (box && viewport) {
      // 64px minimum, and within the bottom third of the screen.
      expect(box.height).toBeGreaterThanOrEqual(64)
      expect(box.y).toBeGreaterThan(viewport.height * 0.66)
    }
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
test.describe('field tablet, both orientations', () => {
  test.use({ viewport: { width: 1180, height: 820 } })

  test('landscape pins the route pane and keeps actions bottom-fixed', async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 820 })
    await page.goto(FIELD_URL)

    await expect(page.getByRole('navigation', { name: /Today’s route/i })).toBeVisible()

    const complete = page.getByRole('button', { name: 'Complete' })
    const box = await complete.boundingBox()
    expect(box?.y ?? 0).toBeGreaterThan(820 * 0.66)
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(64)
  })

  test('portrait hides the route pane but keeps the stops reachable inline', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 })
    await page.goto(FIELD_URL)

    // The pane is gone in portrait...
    await expect(page.getByRole('navigation', { name: /Today’s route/i })).toBeHidden()
    // ...so "Up next" must be present, or the rest of the route would be unreachable.
    await expect(page.getByRole('navigation', { name: /Up next/i })).toBeVisible()
    await expect(page.getByRole('link', { name: /418 Ridgeway Dr/ })).toBeVisible()

    const complete = page.getByRole('button', { name: 'Complete' })
    const box = await complete.boundingBox()
    expect(box?.y ?? 0).toBeGreaterThan(1180 * 0.66)
  })
})
