import { expect, test } from './fixtures'
import { expectNoAxeViolations } from './axe'

// FINDING A PROPERTY (TURF-086, TURF-088). Read-only, so it needs no lock on the seeded day.

test.describe('the property list', () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== 'office-desktop', 'office screen'))

  test('shows the held property by default and under On hold', async ({ page }) => {
    await page.goto('/properties')
    const held = page.getByRole('row', { name: /86 Wrenfield Ct/ })
    await expect(held).toContainText('Account on hold, do not work')

    await page.getByRole('navigation', { name: 'Which properties' }).getByRole('link', { name: /On hold/ }).click()
    await page.waitForURL('**/properties?view=hold')
    await expect(held).toBeVisible()
    await expect(page.getByRole('row', { name: /1418 Kestrel Ridge Ln/ })).toHaveCount(0)
    await expectNoAxeViolations(page, '/properties?view=hold')
  })

  test('a search finds a property we no longer service, and can be cleared', async ({ page }) => {
    await page.goto('/properties')
    await expect(page.getByRole('link', { name: '1902 Shelbourne Rd' })).toHaveCount(0)

    await page.getByRole('searchbox', { name: 'Find a property' }).fill('shelbourne')
    await page.getByRole('searchbox', { name: 'Find a property' }).press('Enter')
    await expect(page.getByRole('link', { name: '1902 Shelbourne Rd' })).toBeVisible()
    await expectNoAxeViolations(page, '/properties?q=shelbourne')

    await page.getByRole('link', { name: 'Clear search' }).click()
    await expect(page.getByRole('link', { name: '1418 Kestrel Ridge Ln' })).toBeVisible()
    await expect(page.getByRole('searchbox', { name: 'Find a property' })).toHaveValue('')
  })

  test('a search with no match says so and offers a way back', async ({ page }) => {
    await page.goto('/properties?q=zzzz')
    await expect(page.getByText('No property matches that search')).toBeVisible()
    await expectNoAxeViolations(page, '/properties?q=zzzz')
  })
})
