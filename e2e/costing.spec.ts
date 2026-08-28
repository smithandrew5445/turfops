import { expect, test } from './fixtures'

// THE JOB-COSTING SCREEN, END TO END (Slice 6, increment 1).
//
// WHY AN E2E SPEC WHEN `job-costing-view-model.test.ts` ALREADY PROVES THE RULES. That suite proves the
// suppression threshold and the pairing logic without a database, which is the right place for them.
// Three things it structurally cannot see, and all three have broken features on this project before:
//
//   1. THE SQL. Right-sizing hangs on a date-range join through `crew_equipment_assignments` — a visit
//      is attributed to the machine the crew HELD THAT DAY. Using the open assignment instead would
//      attribute every historical mow to whatever machine the crew holds now, which destroys the
//      before/after comparison the screen exists to make, and it would do so silently: the page would
//      still render three plausible rates.
//   2. THE PANEL BEING MOUNTED. A component nobody renders shipped here twice, most recently the
//      odometer gap panel, whose Server Action carried a comment about "the fleet list where the gap
//      report lives" while nothing rendered it.
//   3. THE SCREEN BEING REACHABLE. `/equipment` had zero inbound links for the whole of Slice 2.
//      `office-route-reachability.test.ts` now catches that structurally, but a NAV entry pointing at a
//      route is not proof that clicking it lands on the screen.
//
// SO THIS NAVIGATES BY CLICKING. Read-only throughout: it writes nothing and takes no lock.
//
// FIGURES ARE ASSERTED AS SHAPE, NOT AS LITERALS. The verified demo numbers are $53.68/hr for Crew A
// and 0.168 vs 0.200 for its two decks, but every one of them is derived from a seed anchored to the
// day it runs, so a hardcoded '0.168' fails the first time the cadence shifts. The assertions below
// pin the things that must be true of any seeded state: a rate renders in the documented unit, the
// comparison sentence appears, and the assist hours are visibly in the denominator.

test.describe('the job-costing screen', () => {
  // Office-only by permission: `financials:read` is on `CREW_FORBIDDEN_PERMISSIONS` by a module-load
  // invariant, because per-worker profitability measures job mix as much as pace.
  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) < 1000,
    'job costing is an office screen; office-desktop holds the office session',
  )

  test('is reachable by CLICKING from the office shell', async ({ page }) => {
    await page.goto('/board')

    const navLink = page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Job costing' })
    await expect(
      navLink,
      'the office nav has no Job costing link, so the analysis screen is unreachable by clicking',
    ).toBeVisible()

    await navLink.click()
    await expect(page).toHaveURL(/\/costing$/)
    await expect(page.getByRole('heading', { name: 'Job costing', level: 1 })).toBeVisible()
  })

  test('leads with equipment right-sizing and quotes hours per 1,000 sq ft', async ({ page }) => {
    await page.goto('/costing')

    const rightSizing = page.getByRole('heading', { name: 'Equipment right-sizing', level: 2 })
    const crewRate = page.getByRole('heading', { name: /Revenue per worker-hour/, level: 2 })
    await expect(rightSizing).toBeVisible()
    await expect(crewRate).toBeVisible()

    // ORDER IS THE ARGUMENT, so order is asserted. Right-sizing is the defensible number — one crew,
    // one route, two decks — and leading with the crew figure would make the page read as a
    // performance ranking, which roadmap.md § "Two cautions" says it must not.
    const headings = await page.getByRole('heading', { level: 2 }).allInnerTexts()
    expect(headings.indexOf('Equipment right-sizing')).toBeLessThan(
      headings.findIndex((text) => text.startsWith('Revenue per worker-hour')),
    )

    // A rate rendered in its documented unit. Regex rather than a literal: the value drifts with the
    // seed anchor, the UNIT does not.
    await expect(page.getByText(/hrs \/ 1k sq ft/).first()).toBeVisible()
  })

  test('answers the owner question in a sentence, not only as a table', async ({ page }) => {
    await page.goto('/costing')

    // "The 36\" walk-behind takes 19% longer per 1,000 sq ft than the 52\" Toro." A table of three
    // rates is not an answer to 'was the bigger deck worth it'.
    await expect(page.getByText(/takes \d+% longer per 1,000 sq ft than/).first()).toBeVisible()
  })

  test('labels the crew figure "by assignment" and names the confound', async ({ page }) => {
    await page.goto('/costing')

    // THE CAVEAT IS IN THE HEADING, not a footnote. A per-crew dollar figure with the qualifier below
    // the fold is a performance ranking with a disclaimer nobody reads.
    await expect(
      page.getByRole('heading', { name: 'Revenue per worker-hour, by assignment', level: 2 }),
    ).toBeVisible()
    await expect(page.getByText(/as much a measure of which route a crew was given/)).toBeVisible()
  })

  test('shows helping hours inside the denominator, and received hours outside it', async ({
    page,
  }) => {
    await page.goto('/costing')

    // THE ERROR THIS PINS, and it is a real one caught in review rather than a hypothetical: a by-hand
    // query that ignored assists reported Crew A at $56.48/hr when the honest figure is $53.68,
    // because 4.75 hours it worked on another crew's visits were credited to nobody. Both halves of the
    // asymmetry are on the screen so the arithmetic is checkable without opening the query.
    await expect(page.getByText(/\+ [\d.]+ hrs helping others/).first()).toBeVisible()
    await expect(page.getByText(/hrs of help from another crew, which is not in the figure/)).toBeVisible()
  })

  test('states the population every figure is drawn from', async ({ page }) => {
    await page.goto('/costing')

    // A reader who knows the figures rest on 51 of 53 completed visits can judge the report; one who
    // does not has to assume it covers everything, which is what makes a small-n dashboard misleading.
    await expect(page.getByText(/Drawn from \d+ completed visits? carrying both revenue and hours/)).toBeVisible()
  })

  test('is denied to a crew session', async ({ browser }) => {
    // THE GATE, EXERCISED. `financials:read` being crew-forbidden is asserted at module load in
    // `roles.test.ts`, but that proves the table, not that this route consults it. A crew tablet
    // reaching this URL must not see a dollar figure.
    const context = await browser.newContext({ storageState: '.auth/crew.json' })
    const page = await context.newPage()
    await page.goto('/costing')

    // The office LAYOUT redirects a crew session to its own home before the page renders — the
    // stronger of the two outcomes, and the one TURF-041 added. Either that or the denial wall is
    // acceptable; a rendered rate is not.
    await expect(page.getByRole('heading', { name: 'Job costing', level: 1 })).toHaveCount(0)
    await expect(page.getByText(/hrs \/ 1k sq ft/)).toHaveCount(0)

    await context.close()
  })
})
