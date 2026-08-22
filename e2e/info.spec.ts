import { expect, test } from '@playwright/test'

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
    await expect(page.getByText('1 article').first()).toBeVisible()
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
