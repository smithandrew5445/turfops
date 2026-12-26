import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { expectNoAxeViolations } from './axe'
import { restoreSeededVisits } from './restore-visits'
import { claimSeededDay, releaseSeededDay } from './seeded-day-lock'

// OPENING A STOP FROM THE ROUTE (TURF-085). The rows always linked somewhere; the page ignored where.
// Each test therefore checks the ADDRESS or the visit id on screen, never only that a tap did something.

test.describe.configure({ mode: 'serial' })

const bar = (page: Page) => page.getByTestId('visit-action-bar')
const address = (page: Page) => page.locator('#current-job-heading')
const START = { name: 'Start', exact: true }

async function openFromRoute(page: Page, row: RegExp) {
  await page.getByRole('button', { name: 'Route', exact: true }).click()
  await page
    .getByRole('navigation', { name: 'All stops today' })
    .getByRole('link', { name: row })
    .click()
  await expect(page.getByRole('navigation', { name: 'All stops today' })).toHaveCount(0)
}

test.describe('opening a stop from the route', () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) >= 1000, 'the route sheet is the phone layout')

  test.beforeAll(async () => {
    await claimSeededDay()
    await restoreSeededVisits()
  })
  test.afterAll(async () => {
    await restoreSeededVisits()
    await releaseSeededDay()
  })
  test.beforeEach(async ({ page }) => {
    await page.goto('/today')
    await expect(page.getByRole('button', { name: /^Complete$/ })).toBeVisible()
  })

  test('shows that stop, and will not start it while another is running', async ({ page }) => {
    const running = (await address(page).innerText()).trim()
    await openFromRoute(page, /100 Ridgeline Commons Dr/)

    await expect(address(page)).toHaveText('100 Ridgeline Commons Dr')
    await expect(address(page)).toBeFocused()
    await expect(page.getByText('Stop 7 of 8')).toBeVisible()
    await expect(page.getByText(/You’re still working stop 3/)).toBeVisible()
    await expect(page.getByRole('button', START)).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Complete$/ })).toHaveCount(0)
    await expect(bar(page)).toContainText('Finish or skip stop 3 before you start this one.')
    await expectNoAxeViolations(page, 'a stop opened ahead of the running one')

    await page.reload()
    await expect(address(page)).toHaveText('100 Ridgeline Commons Dr')

    await bar(page).getByRole('button', { name: 'Back to stop 3' }).click()
    await expect(address(page)).toHaveText(running)
    await expect(page.getByRole('button', { name: /^Complete$/ })).toBeVisible()
  })

  test('the browser’s Back button returns to the stop before', async ({ page }) => {
    const running = (await address(page).innerText()).trim()
    await openFromRoute(page, /880 Market Sq/)
    await expect(address(page)).toHaveText('880 Market Sq')
    await page.goBack()
    await expect(address(page)).toHaveText(running)
  })

  test('a finished stop opens read-only', async ({ page }) => {
    await openFromRoute(page, /1418 Kestrel Ridge Ln/)
    await expect(address(page)).toHaveText('1418 Kestrel Ridge Ln')
    await expect(page.getByText(/^Finished \d/)).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Before you leave' })).toHaveCount(0)
    await expect(page.getByRole('checkbox')).toHaveCount(0)
    await expect(bar(page)).toContainText('This stop is closed out.')
    await expect(bar(page).getByRole('button')).toHaveText(['Back to stop 3'])
    await expectNoAxeViolations(page, 'a finished stop')
  })

  test('an unknown stop in the address bar shows the current one', async ({ page }) => {
    const running = await bar(page).getAttribute('data-visit-id')
    for (const bad of ['1', 'nope', '%00', '00000000-0000-0000-0000-000000000000']) {
      await page.goto(`/today?stop=${bad}`)
      await expect(bar(page)).toHaveAttribute('data-visit-id', running!)
    }
  })

  test('with no signal: finish a stop, move on, start the next, and reopen on the right one', async ({
    page,
    context,
  }) => {
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
    await page.reload()
    await expect(page.getByRole('button', { name: /^Complete$/ })).toBeVisible()
    await page.waitForFunction(async () => (await caches.match('/today')) !== undefined)
    const first = await bar(page).getAttribute('data-visit-id')

    // `onLine` is pinned false so the reload below cannot make the queue think it is back in range.
    await page.addInitScript(() =>
      Object.defineProperty(navigator, 'onLine', { get: () => false, configurable: true }),
    )
    await context.setOffline(true)

    await page.getByRole('button', { name: /^Complete$/ }).click()
    await expect(page.getByText('Saved on this device')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Before you leave' })).toHaveCount(0)

    await bar(page).getByRole('button', { name: 'Go to stop 4' }).click()
    await expect(page.getByText('Stop 4 of 8')).toBeVisible()
    await expect(bar(page)).not.toHaveAttribute('data-visit-id', first!)
    await page.getByRole('button', START).click()
    await expect(page.getByText('Saved on this device')).toBeVisible()

    await openFromRoute(page, /100 Ridgeline Commons Dr/)
    await expect(bar(page)).toContainText('Finish or skip stop 4 before you start this one.')
    await page.reload()
    await expect(address(page)).toHaveText('100 Ridgeline Commons Dr')
    await expect(bar(page)).toContainText('Finish or skip stop 4 before you start this one.')
  })
})
