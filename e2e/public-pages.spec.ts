import { expect, test } from './fixtures'

import { brand } from '../src/config/brand'
import { PUBLIC_PAGES } from '../src/config/site'
import { DEMO_ACCOUNTS } from '../src/components/public/demo-credentials'

// THE PUBLIC SURFACE, AS A STRANGER SEES IT (TURF-074). Runs in the signed-out project: every
// assertion here is about a visitor with no cookie — a hiring manager, a crawler, a link-preview
// bot — and a stored session would hide exactly the redirect-to-sign-in failure TURF-041 found on
// robots.txt.
//
// Tests the PATH, not a layer (docs/session-handoff.md, process finding 4): real HTTP responses
// from a production build, not the metadata objects the unit tests already cover.

for (const { path } of PUBLIC_PAGES) {
  test(`${path} is reachable signed out, with its own canonical and preview tags`, async ({
    page,
  }) => {
    const response = await page.goto(path)
    // A 200 at THIS url, not a 307 that ended on /sign-in with a 200 of its own.
    expect(response?.status()).toBe(200)
    expect(new URL(page.url()).pathname).toBe(path)

    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

    const head = page.locator('head')
    // The canonical must name THIS page. A shallow metadata merge that fell back to the landing
    // page's canonical would tell a search engine every page is a duplicate of `/`.
    const canonical = await head.locator('link[rel="canonical"]').getAttribute('href')
    expect(new URL(canonical ?? '').pathname).toBe(path)
    expect(await head.locator('meta[name="description"]').getAttribute('content')).toBeTruthy()
    expect(await head.locator('meta[property="og:title"]').getAttribute('content')).toBeTruthy()
    expect(await head.locator('meta[property="og:site_name"]').getAttribute('content')).toBe(
      brand.name,
    )
    expect(await head.locator('meta[name="twitter:card"]').getAttribute('content')).toBe(
      'summary_large_image',
    )
    // Indexable, overriding the (public) layout's noindex.
    const robots = await head.locator('meta[name="robots"]').getAttribute('content')
    expect(robots).toContain('index')
    expect(robots).not.toContain('noindex')
  })
}

test('the sign-in page stays out of search results', async ({ page }) => {
  await page.goto('/sign-in')
  const robots = await page.locator('head meta[name="robots"]').getAttribute('content')
  expect(robots).toContain('noindex')
})

test('robots.txt is served to a crawler and allows only the public pages', async ({ request }) => {
  // `maxRedirects: 0`: the TURF-041 defect was a 307 to /sign-in, which a followed redirect would
  // turn into a 200 carrying an HTML login page.
  const response = await request.get('/robots.txt', { maxRedirects: 0 })
  expect(response.status()).toBe(200)
  const body = await response.text()
  expect(body).toMatch(/^Disallow: \/$/m)
  expect(body).toMatch(/^Allow: \/\$$/m)
  expect(body).toMatch(/^Sitemap: https?:\/\/.+\/sitemap\.xml$/m)
})

test('sitemap.xml lists every public page and nothing else', async ({ request }) => {
  const response = await request.get('/sitemap.xml', { maxRedirects: 0 })
  expect(response.status()).toBe(200)
  const locs = [...(await response.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map(
    (m) => new URL(m[1] ?? '').pathname,
  )
  expect(locs).toEqual(PUBLIC_PAGES.map((p) => p.path))
})

test('the web manifest is reachable without a session', async ({ request }) => {
  // The browser fetches the manifest without credentials, so even a signed-in tablet hit the
  // TURF-041 redirect when installing the crew app.
  const response = await request.get('/manifest.webmanifest', { maxRedirects: 0 })
  expect(response.status()).toBe(200)
  expect((await response.json()).start_url).toBe('/today')
})

test('the link-preview image is a real PNG that a bot can fetch', async ({ page, request }) => {
  await page.goto('/')
  const imageUrl = await page.locator('head meta[property="og:image"]').getAttribute('content')
  expect(imageUrl).toBeTruthy()
  // Fetched by PATH against the server under test: og:image is absolute on the configured origin,
  // which in a local run may not be this server.
  const { pathname, search } = new URL(imageUrl ?? '')
  const response = await request.get(`${pathname}${search}`, { maxRedirects: 0 })
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toBe('image/png')
  expect(await page.locator('head meta[property="og:image:alt"]').getAttribute('content')).toContain(
    brand.name,
  )
})

test('no public page links to a page that does not exist', async ({ page, request }) => {
  // A crawl of every same-origin link on the public pages. Links into the app are expected to
  // redirect to /sign-in for a stranger; what must never happen is a 404 or a 5xx — the family of
  // TURF-041's nine dead links, on the pages a hiring manager reads first.
  const hrefs = new Set<string>()
  for (const { path } of PUBLIC_PAGES) {
    await page.goto(path)
    for (const href of await page.locator('a[href^="/"]').evaluateAll((els) =>
      els.map((el) => el.getAttribute('href') ?? ''),
    )) {
      hrefs.add(href.split('#')[0] ?? href)
    }
  }
  expect(hrefs.size).toBeGreaterThan(0)

  const broken: string[] = []
  for (const href of hrefs) {
    const response = await request.get(href)
    if (response.status() >= 400) broken.push(`${href} → ${response.status()}`)
  }
  expect(broken, `broken links on public pages:\n${broken.join('\n')}`).toEqual([])
})

for (const account of DEMO_ACCOUNTS) {
  test(`"Sign in as ${account.role}" opens sign-in with that login filled in`, async ({ page }) => {
    await page.goto('/')
    await page.getByRole('link', { name: `Sign in as ${account.role}` }).click()
    await expect(page).toHaveURL(new RegExp(`/sign-in\\?demo=${account.key}$`))
    await expect(page.getByLabel('Email')).toHaveValue(account.email)
    await expect(page.getByLabel('Password')).toHaveValue(account.password)
  })
}

test('an unrecognised ?demo= value fills nothing in', async ({ page }) => {
  await page.goto('/sign-in?demo=admin')
  await expect(page.getByLabel('Email')).toHaveValue('')
  await expect(page.getByLabel('Password')).toHaveValue('')
})

// SECURITY HEADERS ON REAL RESPONSES. The unit tests cover what the policy SAYS; this covers that
// it is actually SENT — by next.config's headers() and by the proxy, on a prerendered page, a
// dynamic page, a signed-out redirect, and the service worker script. A matcher or `source`
// pattern that quietly stops covering a path is the regression this catches.
//
// CSP VIOLATIONS ARE CAUGHT ELSEWHERE, by every spec: the browser reports a blocked resource as a
// console error, and the fixture (e2e/fixtures.ts) fails any test that logs one.
test.describe('security headers', () => {
  for (const path of ['/', '/sign-in', '/board', '/sw.js']) {
    test(`${path} carries the security headers and no framework banner`, async ({ request }) => {
      const response = await request.get(path, { maxRedirects: 0 })
      const headers = response.headers()

      expect(headers['x-content-type-options']).toBe('nosniff')
      expect(headers['x-frame-options']).toBe('DENY')
      expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin')
      expect(headers['permissions-policy']).toContain('geolocation=()')
      expect(headers['strict-transport-security']).toMatch(/max-age=\d+/)
      expect(headers['x-powered-by']).toBeUndefined()

      const csp = headers['content-security-policy'] ?? ''
      expect(csp).toContain("frame-ancestors 'none'")
      expect(csp).toContain("object-src 'none'")
      expect(csp).not.toContain("'unsafe-eval'")
    })
  }
})
