import { expect, test } from '@playwright/test'
import { brand } from '../src/config/brand'

// Proves the harness end to end: the app boots, serves a page, and renders the brand name
// from config (ADR-0004) rather than a hardcoded literal.
test('the app serves its home page', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toContainText(brand.name)
})
