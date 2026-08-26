import { expect, test } from './fixtures'

import { infoCategoryRows } from '../src/db/seed/info'

// THE INFORMATION SECTION, END TO END (Slice 3).
//
// What these assert that unit tests structurally cannot: that the two route trees over one dataset
// actually agree, that the audience/status filter holds on a real request rather than in a mocked
// query, and that the crew's binder is REACHABLE — which is the failure this project keeps
// rediscovering (a feature green in CI and unreachable by a human is indistinguishable from unbuilt).
//
// No writes. Everything here reads seeded rows, so there is no cleanup and no shared-state race —
// which, after TURF-039, is a property worth keeping deliberately rather than by luck.

const LOCKDOWN = 'end-of-day-shop-lockdown'
const STRETCHING = 'stretch-before-you-start'
const DRAFT = 'stringing-the-weed-eater'

test.describe('office binder', () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) < 1000, 'the office binder is desktop-only')

  test('lists every article including drafts, and says who each is for', async ({ page }) => {
    await page.goto('/info')

    await expect(page.getByRole('heading', { name: 'Info', level: 1 })).toBeVisible()

    // Published, crew-only and draft all present — the office sees the whole binder.
    await expect(page.getByRole('link', { name: /End of day shop lockdown/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /Stretch before you start/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /Stringing the weed eater/ })).toBeVisible()

    // The DRAFT BADGE is the assertion that matters: without it the office cannot tell what a crew can
    // see, which is the whole reason drafts exist.
    await expect(page.getByRole('link', { name: /Stringing the weed eater/ })).toContainText(/draft/i)
    await expect(page.getByRole('link', { name: /Stretch before you start/ })).toContainText(
      /crew only/i,
    )
  })

  test('renders markdown as real structure, not as source text', async ({ page }) => {
    // The parser's whole justification: a lockdown procedure has to arrive as NUMBERED STEPS, because a
    // step that merges into the paragraph above it is a step that gets skipped — and here that is a
    // fuel can left on a trailer overnight.
    await page.goto(`/info/${LOCKDOWN}`)

    await expect(page.getByRole('heading', { name: 'End of day shop lockdown', level: 1 })).toBeVisible()

    // `## Before anyone leaves` became a real heading, and the steps became a real ordered list.
    await expect(page.getByRole('heading', { name: 'Before anyone leaves' })).toBeVisible()
    const steps = page.locator('ol > li')
    expect(await steps.count()).toBeGreaterThanOrEqual(4)

    // And the marker text is NOT present as literal characters anywhere.
    const body = await page.locator('main, body').first().innerText()
    expect(body).not.toContain('## Before anyone leaves')
    expect(body).not.toContain('1. Walk the trailers')
  })

  test('shows the publish control that matches the article’s state', async ({ page }) => {
    await page.goto(`/info/${LOCKDOWN}`)
    // Published, so the affordance is Unpublish — the opposite would mean the office cannot tell what
    // state the article is in from the control it is offered.
    await expect(page.getByRole('button', { name: 'Unpublish' })).toBeVisible()

    await page.goto(`/info/${DRAFT}`)
    await expect(page.getByRole('button', { name: 'Publish' })).toBeVisible()
    await expect(page.getByText(/no crew can see it until it is published/i)).toBeVisible()
  })

  test('the edit form round-trips the body verbatim', async ({ page }) => {
    // The newline rule TURF-002 established for crew notes applies here for the same reason: a body
    // that comes back reflowed is a body whose numbered list silently became prose on the next save.
    await page.goto(`/info/${LOCKDOWN}/edit`)

    const body = page.getByLabel('The article')
    await expect(body).toBeVisible()
    const value = await body.inputValue()
    expect(value).toContain('## Before anyone leaves')
    expect(value).toContain('1. Walk the trailers.')
    // Blank lines intact — they are what separates blocks.
    expect(value).toContain('\n\n')
  })

  test('offers the formatting help, because a bare textarea without it teaches nothing', async ({
    page,
  }) => {
    await page.goto('/info/new')
    await expect(page.getByText('Formatting')).toBeVisible()
    await expect(page.getByText('## A heading')).toBeVisible()
  })

  test('states the consequence of each audience before it is chosen', async ({ page }) => {
    // "Office only" is the one whose consequence an owner needs to read BEFORE picking it, not after —
    // it is where a pricing-bearing procedure goes, and the alternative is a price on a crew tablet.
    await page.goto('/info/new')
    await expect(page.getByText(/never reaches a crew tablet/i)).toBeVisible()
  })

  test('categories screen counts the articles in each, so retiring one is informed', async ({
    page,
  }) => {
    await page.goto('/info/categories')
    await expect(page.getByRole('heading', { name: 'Categories', level: 1 })).toBeVisible()

    // A COUNT IS RENDERED PER CATEGORY, not specifically "1 article" (TURF-046). The literal was a
    // fact about how the three seeded articles happen to be distributed across categories — publish a
    // second article into any category and this failed, with the screen working perfectly.
    //
    // The requirement the test name states is "counts the articles in each, so retiring one is
    // informed", so the claim is that a number is shown and reads correctly, singular or plural. The
    // regex covers both, which also pins the pluralisation the old literal happened to assert.
    const counts = page.getByText(/^\d+ articles?$/)
    expect(await counts.count()).toBeGreaterThan(0)

    // ONE PER SEEDED CATEGORY. `infoCategoryRows` is the table the screen renders from, so this fails
    // if a category stops reporting its count — the actual regression worth catching.
    expect(await counts.count()).toBe(infoCategoryRows.length)
  })
})

test.describe('crew binder', () => {
  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) >= 1000,
    'the crew binder is asserted on the mobile project, which carries the crew session',
  )

  test('is REACHABLE from the route screen', async ({ page }) => {
    // The assertion this whole spec exists for. A binder nobody can navigate to is unbuilt, whatever the
    // unit tests say — and the link is conditional on there being something to read, so this also proves
    // that condition resolves true against seeded data.
    await page.goto('/today')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

    const link = page.getByRole('link', { name: /Shop info/i })
    await expect(link).toBeVisible()

    // 48px is docs/standards.md's hard floor for a gloved tap.
    const box = await link.boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(48)
  })

  test('shows published articles and HIDES the draft', async ({ page }) => {
    // The status filter, on a real request. A draft on a crew tablet is an unfinished procedure being
    // followed as though it were finished.
    await page.goto('/today/info')
    await expect(page.getByRole('heading', { name: 'Shop info' })).toBeVisible()

    await expect(page.getByRole('link', { name: /End of day shop lockdown/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /Stretch before you start/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /Stringing the weed eater/ })).toHaveCount(0)
  })

  test('a draft is not reachable by URL either, not merely hidden from the list', async ({ page }) => {
    // Hiding a link is not access control. This is the assertion that would catch a filter applied in the
    // component rather than in the WHERE clause.
    await page.goto(`/today/info/${DRAFT}`)
    await expect(page.getByText(/that one’s not here/i)).toBeVisible()
  })

  test('renders an article at field density with its structure intact', async ({ page }) => {
    await page.goto(`/today/info/${STRETCHING}`)

    await expect(page.getByRole('heading', { name: 'Stretch before you start', level: 1 })).toBeVisible()
    // The bullets survived as a list, and the bolded lead-ins as bold.
    expect(await page.locator('ul > li').count()).toBeGreaterThanOrEqual(4)
    await expect(page.locator('strong', { hasText: 'Hamstrings.' })).toBeVisible()

    // The article's own date, quiet and informational — a procedure is far less time-sensitive than a
    // route, so this must NOT be the escalating notice TURF-027 uses for route staleness.
    await expect(page.getByText(/last updated/i)).toBeVisible()
  })

  test('links out with plain anchors, so an offline tablet can navigate', async ({ page }) => {
    // NOT COSMETIC. A <Link> soft-navigates by fetching an RSC payload, and the service worker refuses to
    // cache RSC by design — that refusal is what keeps office revenue off a crew tablet. So a Link here
    // would fail offline against a document sitting in CacheStorage: the cache would be provably
    // populated and functionally useless, and it would pass every online test.
    await page.goto('/today/info')
    const link = page.getByRole('link', { name: /End of day shop lockdown/ })
    await expect(link).toBeVisible()

    // Next's <Link> attaches its own router listeners; a plain anchor has none of that. The checkable
    // difference is the absence of the prefetch marker Next puts on client-routed links.
    await expect(link).not.toHaveAttribute('data-prefetch', /.*/)
  })

  test('no money reaches the binder, on any screen', async ({ page }) => {
    // `FieldDay` has no field able to hold a price, but an ARTICLE BODY is free text and
    // `assertNoRestrictedFields` matches on field NAMES — so it cannot see a price typed into a
    // paragraph. `audience: 'office'` is the control for that, and this asserts the seeded binder honours
    // it. innerText, not textContent: the latter includes <script> and Next's dev bootstrap contains
    // "$RT=performance.now()", which trips a naive currency regex.
    for (const path of ['/today/info', `/today/info/${LOCKDOWN}`, `/today/info/${STRETCHING}`]) {
      await page.goto(path)
      const visible = await page.locator('body').innerText()
      expect(visible, path).not.toMatch(/\$\s?\d/)
      expect(visible, path).not.toMatch(/revenue|invoice|per visit rate/i)
    }
  })
})

test.describe('the binder in a dead zone (Slice 3 — offline pinning)', () => {
  // Crew-only: pinning exists for the tablet, and the mobile project carries the crew session.
  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) >= 1000,
    'offline pinning is a crew-tablet behaviour; field-mobile holds the crew session',
  )

  // Serial: these share a service-worker registration and a CacheStorage, both per-context.
  test.describe.configure({ mode: 'serial' })

  // ---------------------------------------------------------------------------------------------
  // HOW THE RADIO IS KILLED HERE, AND WHY IT DIFFERS FROM offline-queue.spec.ts
  //
  // That spec uses `page.route(...).abort()` because it needs the HMR websocket alive to hydrate an
  // INTERACTIVE screen. This spec asserts on DOCUMENTS, which need no hydration, and for documents
  // `page.route` is the wrong tool: the service worker intercepts a navigation BEFORE it reaches
  // Playwright's network layer, so the abort route never fires at all.
  //
  // I got this wrong first and the tests passed for it. Instrumented, `route aborts: 0` — every
  // navigation was answered by the worker from cache while the network was, as far as Playwright was
  // concerned, untouched. Combined with an assertion that only checked for a level-1 heading, the
  // suite passed with pinning entirely disabled, because the worker's own offline fallback is an h1
  // saying "No connection".
  //
  // `context.setOffline(true)` alone is the honest switch for this spec: verified by disabling the
  // pinning branch and watching the article return 503 with the fallback body, which is exactly the
  // failure these tests must be able to see.
  // ---------------------------------------------------------------------------------------------

  /**
   * Waits until the worker controls the page AND has been told which articles are pinned.
   *
   * The second wait is the one specific to this increment: the pinned list is announced from
   * `/today`, after the viewer role, so a test that went offline before the message landed would
   * fail for a race rather than for the behaviour.
   */
  async function waitForPinnedCache(page: import('@playwright/test').Page): Promise<void> {
    // THE PRECONDITION IS A LOOP, NOT A SEQUENCE, and that is the correction worth recording.
    //
    // My first version was: load /today, reload once, visit the article, wait for the cache entry.
    // It passed in isolation and on a single-file run, and failed inside the full 226-test suite —
    // twice, including after a fix aimed at the wrong cause. What is actually going on is that THREE
    // asynchronous things have to line up before an article can be cached: the worker has to be
    // controlling the page, it has to have been told the viewer is crew, and it has to have been told
    // the slug list. Each is a postMessage to a worker the browser may have let go idle, and a fixed
    // number of reloads is a bet on how long that takes on a machine that is also running 225 other
    // tests.
    //
    // So this drives the app the way a crew does — open the route, open the binder, open the article —
    // and repeats until the worker actually holds what it needs, checking the worker's OWN state
    // rather than a proxy for it. Bounded, so a genuine failure still fails rather than hanging.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await page.goto('/today')
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, {
        timeout: 20_000,
      })

      // Visiting these ONLINE first is not a test convenience — it is the feature's real limit. The
      // worker caches on first fetch and cannot conjure a document it has never seen, which is why the
      // badge says "Saved on this device" rather than "always available".
      await page.goto('/today/info')
      await page.goto(`/today/info/${LOCKDOWN}`)

      const ready = await page.evaluate(async (slug) => {
        const names = await caches.keys()
        const route = names.find((name) => name.startsWith('turfops-route-'))
        if (!route) return false
        const cache = await caches.open(route)
        const index = await cache.match('/today/info')
        const article = await cache.match(`/today/info/${slug}`)
        return index !== undefined && article !== undefined
      }, LOCKDOWN)

      if (ready) return
    }

    throw new Error(
      'The worker never cached the binder index and the pinned article after five passes. That is a ' +
        'real failure of the pinning path, not a slow machine.',
    )
  }

  test('a PINNED article is readable with the radio off', async ({ page, context }) => {
    // THE POINT OF THE INCREMENT. A crew at the back of a property with no signal can still read the
    // shop's own procedure — which is exactly where the binder is least reachable and most needed.
    await waitForPinnedCache(page)

    await context.setOffline(true)

    await page.goto(`/today/info/${LOCKDOWN}`)

    // THE ARTICLE'S OWN TITLE, not merely "an h1 rendered". My first version asserted a level-1
    // heading and the absence of a string that does not appear anywhere — and it PASSED with pinning
    // disabled, because the worker's offline fallback is itself an h1 saying "No connection". A test
    // that cannot fail proves nothing, so this asserts the content that only the real document has.
    await expect(page.getByRole('heading', { name: /End of day shop lockdown/i })).toBeVisible({
      timeout: 10_000,
    })
    const visible = await page.locator('body').innerText()
    expect(visible).not.toMatch(/No connection/)
    // And the body text, so a cached shell with no article in it would still fail.
    expect(visible.length).toBeGreaterThan(200)
  })

  test('the binder INDEX is readable offline, so a pinned article can be reached', async ({
    page,
    context,
  }) => {
    // Without the index the articles are provably cached and functionally unreachable: a crew taps
    // "Shop info", gets the fallback, and never arrives at the document sitting on disk.
    await waitForPinnedCache(page)

    await context.setOffline(true)

    await page.goto('/today/info')

    await expect(page.getByRole('heading', { name: 'Shop info' })).toBeVisible({ timeout: 10_000 })
    await expect(page.getByRole('link', { name: /End of day shop lockdown/ })).toBeVisible()
    // The fallback would satisfy neither of the above, but assert its absence explicitly so the
    // failure message says which document was served rather than which element was missing.
    expect(await page.locator('body').innerText()).not.toMatch(/No connection/)
  })

  // THE BADGE TESTS WERE REWRITTEN BY TURF-047, and the old one is worth describing because it was
  // asserting the bug. It loaded `/today/info` on a fresh context and expected two "Saved on this
  // device" badges. It passed — and the articles were not on the device at all. The badge was rendering
  // `is_offline_pinned`, a column the OFFICE sets on the SERVER, under wording that claims something
  // about the crew's disk. The test agreed with the code and both were wrong about the same thing.
  //
  // So these two tests are deliberately a PAIR, and the first one is the one that matters: the same
  // screen, the same pinned articles, and the badge must say different things depending on what is
  // actually cached. A single test could not distinguish a correct badge from the old one.

  test('the badge does NOT claim a pinned article is saved before it has been cached', async ({
    page,
  }) => {
    // A FRESH CONTEXT: pinned in the database, never opened on this device, so nothing is in the route
    // cache. This is the exact state the crew is in when they arrive at the shop in the morning, and the
    // state the old badge lied about.
    await page.goto('/today/info')

    // The pinned articles are present as links — the screen works, this is not an error state.
    await expect(page.getByRole('link', { name: /End of day shop lockdown/ })).toBeVisible()

    // And the badge tells the truth about them, naming the remedy while there is still signal.
    await expect(page.getByText('Not saved yet').first()).toBeVisible()
    await expect(page.getByText('Saved on this device')).toHaveCount(0)
  })

  test('the badge confirms an article once it really is on the device', async ({ page }) => {
    // Same screen, same rows, after the worker has actually cached them. The badge flips only because
    // the DEVICE changed, which is the property the whole ticket is about.
    await waitForPinnedCache(page)

    await page.goto('/today/info')

    await expect(page.getByText('Saved on this device').first()).toBeVisible({ timeout: 10_000 })

    // AND THE UNCACHED ONE STILL SAYS SO. `waitForPinnedCache` only opens LOCKDOWN, so the second
    // pinned article is deliberately left uncached — proving the badge is per-article rather than a
    // single flag flipped for the whole screen once anything lands. A badge that went green everywhere
    // on the first cache hit would pass a test that only looked for the reassuring string.
    await expect(page.getByText('Not saved yet').first()).toBeVisible()
  })
})
