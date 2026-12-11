import { expect, test } from './fixtures'

import { propertyId } from '../src/db/seed/data'

// "LOAD EARLIER ACTIVITY" ACTUALLY LOADS EARLIER ACTIVITY (TURF-066).
//
// The link existed for months and reloaded the same 25 rows, because the page never read
// `?history=all`. Asserting that the link is present, or that the URL changed, both pass against
// that no-op. The assertion that would have caught it is the one made here: clicking it changes
// THE NUMBER OF RENDERED ENTRIES.
//
// 1418 Kestrel Ridge is the seeded deep-history property: over 25 visits, deliberately, so the
// affordance renders at all (src/db/seed/data.ts). Read-only, so no seeded-day lock.

const PROPERTY_URL = `/properties/${propertyId('hollen-ridgeway')}`

test.describe('the property activity thread', () => {
  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) < 1000,
    'the property record is office-only; the mobile project carries the crew session',
  )

  test('"Load earlier activity" renders more entries than the default page', async ({ page }) => {
    await page.goto(PROPERTY_URL)

    const thread = page.locator('[aria-labelledby="activity-thread-heading"]')
    const entries = thread.locator('ol').first().locator(':scope > li')

    await expect(entries).toHaveCount(25)
    await thread.getByRole('link', { name: /Load earlier activity/ }).click()

    await expect(page).toHaveURL(/\?history=all/)
    await expect.poll(() => entries.count()).toBeGreaterThan(25)

    // The full page does not offer a second "load more" that would load the same rows.
    await expect(thread.getByRole('link', { name: /Load earlier activity/ })).toHaveCount(0)
  })

  test('an unrecognised ?history= value shows the default page', async ({ page }) => {
    await page.goto(`${PROPERTY_URL}?history=everything`)

    const thread = page.locator('[aria-labelledby="activity-thread-heading"]')
    await expect(thread.locator('ol').first().locator(':scope > li')).toHaveCount(25)
    await expect(thread.getByRole('link', { name: /Load earlier activity/ })).toBeVisible()
  })
})
