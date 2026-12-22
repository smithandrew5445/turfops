import { test } from './fixtures'
import { expectNoAxeViolations } from './axe'

// The public pages, signed out. The file name ends in `public-pages.spec.ts` so it runs in the
// `signed-out` project (playwright.config.ts), which is the visitor these pages are written for.
for (const path of ['/', '/faq', '/privacy', '/terms', '/sign-in']) {
  test(`${path} meets WCAG AA (automated checks)`, async ({ page }) => {
    await page.goto(path)
    await expectNoAxeViolations(page, path)
  })
}
