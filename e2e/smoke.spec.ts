import { expect, test } from './fixtures'
import { brand } from '../src/config/brand'

// Proves the harness end to end: the app boots, serves the landing page anonymously, and renders
// the brand name from config (ADR-0004) rather than a hardcoded literal.
//
// The brand assertion moved OFF the h1. It used to read `getByRole('heading', {level: 1})` and
// contain `brand.name`, which passed only while `/` was a placeholder whose headline WAS the
// product name. The landing page now leads with the problem it solves — a hiring manager reads a
// sentence, not a logo — so that assertion failed on correct work. Pinning the brand to the h1
// also fought ADR-0004: the name is a placeholder that will change, and a headline is copy, not
// configuration. It is asserted somewhere on the page instead, which is what ADR-0004 actually
// requires.
test('the app serves its landing page to an anonymous visitor', async ({ page }) => {
  // No storage state: this must work with no cookie. '/' was private until TURF-024, which sent
  // exactly this visitor to /sign-in — the one page written for them was the one they could not
  // reach. A 200 with content here is that regression's tripwire.
  const response = await page.goto('/')
  expect(response?.status()).toBe(200)

  // A real h1 with real copy, rather than asserting the exact sentence: pinning marketing prose
  // in an e2e test makes every copy edit a test failure and teaches people to ignore the suite.
  const h1 = page.getByRole('heading', { level: 1 })
  await expect(h1).toBeVisible()
  expect((await h1.innerText()).trim().length).toBeGreaterThan(20)

  // ADR-0004: the name comes from src/config/brand.ts and is never hardcoded elsewhere.
  await expect(page.getByText(brand.name).first()).toBeVisible()
})

test('the landing page offers a way in', async ({ page }) => {
  // The page exists to get someone into the demo. A landing page with no reachable sign-in is a
  // brochure — and this link is the whole point of making the route public.
  await page.goto('/')
  const signIn = page.getByRole('link', { name: /sign in|try it|open the demo/i }).first()
  await expect(signIn).toBeVisible()
  // THE HREF, NOT A CLICK. This file runs in the SIGNED-IN projects, and /sign-in bounces an
  // authenticated visitor to their role home — so following the link races that redirect: the office
  // session usually sampled /sign-in in time and the crew session usually landed on /today first.
  // The click-through is asserted signed out, where it means something, in public-pages.spec.ts.
  await expect(signIn).toHaveAttribute('href', /^\/sign-in(\?|$)/)
})
