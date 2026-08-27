import postgres from 'postgres'
import { expect, test } from './fixtures'

import { businessLocalDate } from '../src/lib/datetime'

// THE OFFICE ODOMETER GAP REPORT, END TO END (TURF-060).
//
// WHY THIS EXISTS RATHER THAN MORE UNIT TESTS. `odometer-gap-panel.test.ts` proves the classification
// rule exhaustively without a database, and it is the right place for that. What it structurally
// cannot see is the three things that actually broke features on this project before:
//
//   1. THE QUERY'S JOINS. The derived crew is a date-range left join and the previous reading is a
//      correlated subquery. Both are the kind of SQL a mock cannot check, and getting the left join
//      wrong would silently drop the machine with no assignment — a report of omissions that omits.
//   2. THE PANEL BEING MOUNTED AT ALL. A component nobody renders is the exact defect that shipped
//      here twice: `revalidatePath('/equipment')` in `recordEquipmentLog` carried a comment saying
//      "the office fleet list where the gap report lives" while nothing rendered it.
//   3. THE SCREEN BEING REACHABLE. `/equipment` had NO inbound link from anywhere in the app, and
//      every existing spec enters with `page.goto()`, which is blind to that.
//
// SO THIS SPEC NAVIGATES BY CLICKING, not by goto. That is deliberate and it is the point of the
// first test below.
//
// READ-ONLY AGAINST THE SEEDED STATE. Unlike the crew-facing spec this writes nothing: the seed
// deliberately stops at YESTERDAY (src/db/seed/equipment.ts), so the gap report has a real, stable
// shape to assert — Truck 1 logged, Truck 2 and the skid steer not. No cleanup needed, and no lock,
// because nothing here mutates shared rows.
//
// Deliberately raw `postgres` rather than the Drizzle client: that module is `server-only` and carries
// the hot-reload pool singleton, neither of which belongs in a Playwright worker.

function connect() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set; the odometer gap spec reads seeded rows.')
  return postgres(url, { max: 1, onnotice: () => {} })
}

/** Yesterday, which is what the report defaults to. Derived, never hardcoded — a literal would fail
 *  the day after it was written, which is the seeded-day trap this project has hit repeatedly. */
function reportDay(): string {
  const day = new Date(`${businessLocalDate()}T00:00:00Z`)
  day.setUTCDate(day.getUTCDate() - 1)
  return day.toISOString().slice(0, 10)
}

test.describe('the office odometer gap report', () => {
  // Office-only: this reads the whole fleet and which crew held each machine, which is office
  // information by permission (`equipment:read:list` is crew-forbidden by a module-load invariant).
  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) < 1000,
    'the gap report is an office screen; office-desktop holds the office session',
  )

  test('is reachable by CLICKING from the office shell, not only by URL', async ({ page }) => {
    // THE REGRESSION THIS PINS, and it is not hypothetical. `/equipment` — the whole of Slice 2 plus
    // TURF-033's assignment history — had zero inbound links from anywhere in the app. It was
    // reachable only by hand-typing a URL, while the landing page advertised "equipment tracking" as
    // shipped. It survived because every other spec enters the slice with `page.goto('/equipment')`,
    // which proves intra-slice links and is blind to the entry point. Same mechanism left Slice 3's
    // shop binder unreachable.
    //
    // So this navigates the way a human does: land on the office home, then click.
    await page.goto('/board')

    const navLink = page.getByRole('navigation', { name: 'Main' }).getByRole('link', {
      name: 'Equipment',
    })
    await expect(
      navLink,
      'the office nav has no Equipment link, so the fleet screens are unreachable by clicking',
    ).toBeVisible()

    await navLink.click()
    await expect(page).toHaveURL(/\/equipment$/)
    await expect(page.getByRole('heading', { name: 'Equipment', level: 1 })).toBeVisible()
  })

  test('names every machine with no reading, and says which crew to ask', async ({ page }) => {
    await page.goto('/equipment')

    const panel = page.getByRole('region', { name: /mileage for/i })
    await expect(panel).toBeVisible()

    // THE DENOMINATOR, read from the DATABASE rather than hardcoded. A test that restates a constant
    // proves only that two copies of it match; this asserts the panel agrees with the rows.
    const sql = connect()
    const [machines] = await sql`
      select count(*)::int as n from equipment
      where deleted_at is null and category in ('truck', 'skid_steer')
        and status in ('active', 'in_repair')
    `
    const [logged] = await sql`
      select count(*)::int as n from equipment_daily_logs l
      join equipment e on e.id = l.equipment_id
      where l.log_date = ${reportDay()} and e.deleted_at is null
        and e.status in ('active', 'in_repair')
    `
    await sql.end()

    await expect(panel).toContainText(`${logged?.n ?? 0} of ${machines?.n ?? 0}`)

    // TRUCK 2 IS THE CASE THE TICKET SINGLED OUT: seeded with NO open assignment row, deliberately, as
    // a realistic backup truck. The derived-crew join must not drop it — an inner join would, and the
    // report would silently omit the machine it exists to surface.
    const truck2 = panel.getByRole('listitem').filter({ hasText: /Truck 2/ })
    await expect(truck2).toBeVisible()
    await expect(truck2).toContainText(/no crew assigned/i)
    await expect(truck2).toContainText(/no reading/i)
  })

  test('leaves out the truck that HAS a reading', async ({ page }) => {
    // The other half of the same claim, and the one that would catch an inverted filter. A report that
    // lists everything is as useless as one that lists nothing: Truck 1 carries a seeded reading for
    // yesterday, so it must be absent.
    //
    // Asserted INSIDE the panel — `/equipment` also renders the full fleet table below, where Truck 1
    // legitimately appears. A page-wide check would pass while the panel was wrong.
    await page.goto('/equipment')
    const panel = page.getByRole('region', { name: /mileage for/i })
    await expect(panel).toBeVisible()

    await expect(panel.getByRole('listitem').filter({ hasText: /Truck 1/ })).toHaveCount(0)
    // And it IS on the page, in the fleet table — proving the assertion above is about the panel's
    // filtering rather than about Truck 1 being missing from the screen entirely.
    await expect(page.getByRole('table').getByText(/Truck 1/).first()).toBeVisible()
  })

  test('reports YESTERDAY, not today', async ({ page }) => {
    // Today's readings are legitimately incomplete until the crews park. A report defaulting to today
    // would show every truck as missing at 2pm every day, which is how the office learns to ignore it.
    await page.goto('/equipment')

    const expected = new Date(`${reportDay()}T00:00:00Z`).toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    })
    await expect(page.getByRole('region', { name: /mileage for/i })).toContainText(expected)
  })

  test('is not reachable by a crew session', async ({ browser }) => {
    // The gap report names every machine in the fleet and who held it. `equipment:read:list` is on the
    // crew-forbidden list, so the whole screen must be denied — and the check is worth making end to
    // end because UI-level hiding protects nothing (ADR-0002).
    //
    // A fresh context with the CREW storage state, since this file's default is the office session.
    // `.auth/crew.json`, matching playwright.config.ts:89 — read from the config rather than guessed
    // (my first attempt invented `playwright/.auth/`, and the spec failed on a missing file rather
    // than on the behaviour it exists to check).
    const context = await browser.newContext({ storageState: '.auth/crew.json' })
    const page = await context.newPage()
    try {
      await page.goto('/equipment')
      // route-policy redirects a crew away from an office route rather than rendering a denial wall.
      await expect(page).not.toHaveURL(/\/equipment$/)
      await expect(page.getByRole('region', { name: /mileage for/i })).toHaveCount(0)
    } finally {
      await context.close()
    }
  })
})
