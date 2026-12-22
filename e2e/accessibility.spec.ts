import { test } from './fixtures'
import { expectNoAxeViolations } from './axe'

// The signed-in screens, each in the project whose role uses it: office pages on a desktop, the crew
// route on a phone in the field's dark scheme.
const OFFICE_PATHS = ['/board', '/customers', '/properties', '/equipment', '/crews', '/costing', '/info']

test.describe('office screens', () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== 'office-desktop', 'office screens'))

  for (const path of OFFICE_PATHS) {
    test(`${path} meets WCAG AA (automated checks)`, async ({ page }) => {
      await page.goto(path)
      await expectNoAxeViolations(page, path)
    })
  }

  test('a customer and a property detail page meet WCAG AA', async ({ page }) => {
    await page.goto('/customers')
    await page.locator('a[href^="/customers/"]:not([href$="/new"])').first().click()
    await page.waitForURL(/\/customers\/[0-9a-f-]{36}/)
    await expectNoAxeViolations(page, page.url())

    await page.goto('/properties')
    await page.locator('a[href^="/properties/"]:not([href$="/new"])').first().click()
    await page.waitForURL(/\/properties\/[0-9a-f-]{36}/)
    await expectNoAxeViolations(page, page.url())
  })
})

test.describe('crew screen', () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== 'field-mobile', 'crew screen'))

  test('today’s route meets WCAG AA (automated checks)', async ({ page }) => {
    await page.goto('/today')
    await expectNoAxeViolations(page, '/today')
  })

  test('a stop meets WCAG AA (automated checks)', async ({ page }) => {
    await page.goto('/today?stop=1')
    await expectNoAxeViolations(page, '/today?stop=1')
  })
})
