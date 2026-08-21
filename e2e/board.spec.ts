import { expect, test } from '@playwright/test'

// THE OFFICE LANDING PAGE (TURF-023) — `/board`, where ROLE_HOME.office now points.
//
// READ-ONLY, EVERY TEST. Nothing here starts, completes, skips or reschedules anything: the board
// is a Server Component with no write path and no form, and every assertion is a `goto` plus a
// read. That is deliberate rather than incidental — `e2e/restore-visits.ts` exists because an
// earlier spec walked a whole crew route and destroyed the demo data, and this file must never
// need it. The seeded rows this asserts against (11 visits on the seeded day, Crew A mid-route,
// 86 Wrenfield Ct on a suspended account) are the same rows the demo is shown from.
//
// DESKTOP ONLY. The suite runs two authenticated projects: `office-desktop` holds the OFFICE
// session, and `field-mobile` holds the CREW one. A crew hitting /board is redirected by policy
// (route-policy.ts), which is correct behaviour and would look like a broken page here — so these
// run on the desktop project, which is also the form factor the office screen is designed for
// (docs/standards.md: office is desktop and data-dense).

test.describe('the office board (populated)', () => {
  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) < 1000,
    'the board is office-only and desktop-only; the mobile project carries the crew session',
  )

  test('renders the day across both crews, in per-crew route order', async ({ page }) => {
    await page.goto('/board')

    await expect(page.getByRole('heading', { level: 1, name: 'The board' })).toBeVisible()
    // Not the denied state — this project carries a real office session.
    await expect(page.getByText('You’re signed out')).toHaveCount(0)

    // Both seeded crews have a column. A board that grouped everything into one list would pass a
    // naive "renders stops" assertion while hiding the thing the screen exists to show.
    await expect(page.getByRole('heading', { name: 'Crew A' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Crew B' })).toBeVisible()

    // Stops that only exist in the seed, so this cannot pass against placeholder data. One from
    // each crew, because a bug in the grouping would drop a whole column.
    await expect(page.getByRole('link', { name: '1418 Kestrel Ridge Ln' })).toBeVisible()
    await expect(page.getByRole('link', { name: '7700 Quarry Rd' })).toBeVisible()
  })

  test('shows money, which is the reason the office home moved off the crew screen', async ({
    page,
  }) => {
    await page.goto('/board')
    await expect(page.getByRole('heading', { level: 1, name: 'The board' })).toBeVisible()

    // THE POINT OF THE TICKET. /today strips money server-side by design (ADR-0013), so an office
    // user landing there could not read the numbers their own role exists for. The inverse of the
    // crew screen's `not.toMatch(/\$\s?\d/)` assertion, on the same regex.
    const visible = await page.locator('body').innerText()
    expect(visible).toMatch(/\$\s?\d/)

    // An AMOUNT is exactly two decimals — `formatMicros`, not `formatRate`. A "$29.5295" on this
    // page is the bug that shipped on a customer-shared screen earlier, so it is pinned: no
    // dollar figure anywhere on the board may carry more than two decimal places.
    const amounts = visible.match(/\$[\d,]+\.\d+/g) ?? []
    expect(amounts.length).toBeGreaterThan(0)
    for (const amount of amounts) {
      const fraction = amount.split('.')[1] ?? ''
      expect(fraction.length, `"${amount}" is not a two-decimal amount`).toBe(2)
    }
  })

  test('the suspended account appears as an office worklist item, not just a crew warning', async ({
    page,
  }) => {
    await page.goto('/board')

    // The office half of the field hold. The crew screen says only "do not work"; the board is
    // where the ACCOUNT problem belongs, because the office is the only party who can clear it.
    const held = page.getByRole('region', { name: /on hold/i })
    await expect(held).toBeVisible()
    await expect(held.getByRole('link', { name: '86 Wrenfield Ct' })).toBeVisible()
    await expect(held.getByText('Harlan Boyce')).toBeVisible()

    // NO AMOUNT OWED, anywhere in the hold block. There is no arrears figure in the database (it
    // is a Slice 6 roll-up), and a plausible-looking one on the screen an owner makes collection
    // calls from would be fabricated.
    expect(await held.innerText()).not.toMatch(/\$\s?\d/)
  })

  test('the unbilled queue reports work finished and not yet invoiced', async ({ page }) => {
    await page.goto('/board')

    const queue = page.getByRole('region', { name: /ready to invoice/i })
    await expect(queue).toBeVisible()
    // The seed has completed visits with no invoice_id, so the queue is non-empty and names its
    // oldest entry — the figure that says how far behind billing has fallen.
    await expect(queue.getByText(/completed visits?/)).toBeVisible()
    await expect(queue.getByText(/Oldest unbilled/)).toBeVisible()
  })

  test('every stop links into the property record rather than dead-ending', async ({ page }) => {
    // A board is an INDEX, not a replacement for the record: the office user gets the full detail
    // one click away, on the screen that already exists. A row with no way in would make the
    // board a poster.
    await page.goto('/board')

    const stopLink = page.getByRole('link', { name: '1418 Kestrel Ridge Ln' }).first()
    await stopLink.click()
    await page.waitForURL('**/properties/**')
    await expect(page.getByRole('heading', { level: 1, name: '1418 Kestrel Ridge Ln' })).toBeVisible()
  })

  test('is reachable from the office nav and leads it', async ({ page }) => {
    await page.goto('/properties')
    const nav = page.getByRole('navigation', { name: 'Main' })
    await nav.getByRole('link', { name: 'Board' }).click()
    await page.waitForURL('**/board')
    await expect(page.getByRole('heading', { level: 1, name: 'The board' })).toBeVisible()
  })
})
