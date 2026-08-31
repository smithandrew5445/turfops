import postgres from 'postgres'
import { expect, test } from './fixtures'

// THE OFFICE NO-SALT EXCEPTION WORKLIST, END TO END (TURF-028 (d)).
//
// WHAT ONLY AN E2E CAN SEE. `no-salt-exception-view-model.test.ts` proves the ordering and the count
// with no database, and `integration/no-salt-exceptions.test.ts` proves the predicate against real
// Postgres. Three things neither can reach:
//
//   1. THE PANEL BEING MOUNTED. A component nobody renders is the defect that has shipped on this
//      project more than once — the odometer gap panel's own action carried a comment about "the fleet
//      list where the gap report lives" while nothing rendered it. This one is mounted TWICE, in the
//      has-work branch and the empty-state branch of `/board`, and only a rendered page proves it.
//   2. THE TWO ROW SHAPES. Explained quotes the crew; unexplained names the crew to ask and states
//      what the property does take. They read differently on purpose, and the difference is the whole
//      point of the list.
//   3. THE PERMISSION. `visit:read:all` is crew-forbidden by a module-load invariant, and UI hiding
//      protects nothing (ADR-0002).
//
// SEEDED, PAST, AND NOT TODAY'S DAY. The exception is the Feb 4 storm at 2207 Birch Hollow Way, so
// this file needs no `withSeededDayLock`: nothing it touches is on the seeded day that the crew-facing
// specs mutate. The one test that DOES write clears a single column on that one historical visit and
// restores it in a `finally`.
//
// Deliberately raw `postgres` rather than the Drizzle client: that module is `server-only` and carries
// the hot-reload pool singleton, neither of which belongs in a Playwright worker.

function connect() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set; the no-salt spec reads seeded rows.')
  return postgres(url, { max: 1, onnotice: () => {} })
}

const EXCEPTION_ADDRESS = '2207 Birch Hollow Way'

test.describe('the office no-salt exception worklist', () => {
  // SERIAL WITHIN THE FILE. The unexplained test clears a column two other tests here assert on, and
  // under `fullyParallel` they raced — the "Explained" assertion read the row mid-clear and failed on
  // a state neither test owns. Serial is the fix rather than a lock: the contention is entirely
  // between these tests, and no other spec reads a February visit.
  test.describe.configure({ mode: 'serial' })

  // Office-only: it reads across every property and names crews, which is office information by
  // permission.
  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) < 1000,
    'the worklist is an office screen; office-desktop holds the office session',
  )

  test('lists the seeded application with the crew’s own words, and the denominator', async ({
    page,
  }) => {
    await page.goto('/board')

    const panel = page.getByRole('region', { name: /no-salt exceptions/i })
    await expect(
      panel,
      'the no-salt exception panel is not rendered on /board, so the report is unreachable',
    ).toBeVisible()

    // THE DENOMINATOR, READ FROM THE DATABASE rather than restated. A test that hardcodes a constant
    // proves only that two copies of it match; this asserts the panel agrees with the rows.
    const sql = connect()
    const [properties] = await sql<{ n: number }[]>`
      select count(*)::int as n from properties where is_no_salt = true and is_active = true`
    const [seeded] = await sql<{ reason: string | null }[]>`
      select v.no_salt_exception_reason as reason
      from visits v join properties p on p.id = v.property_id
      where p.address_line1 = ${EXCEPTION_ADDRESS} and v.no_salt_exception_reason is not null
      limit 1`
    await sql.end()

    await expect(panel).toContainText(`${properties?.n ?? 0}`)
    await expect(panel).toContainText(/that refuse salt/i)

    const row = panel.getByRole('listitem').filter({ hasText: EXCEPTION_ADDRESS })
    await expect(row).toBeVisible()
    await expect(row).toContainText('Pet-safe de-icer')
    await expect(row).toContainText('Explained')
    // The reason VERBATIM — this is the line an owner reads back during a customer call, so a
    // paraphrase would be the wrong thing on the screen. Asserted on a fragment of the seeded text
    // read from the row itself, so rewording the seed does not fail the test for the wrong reason.
    const reason = seeded?.reason
    expect(reason, 'the seed no longer carries a no-salt exception reason').toBeTruthy()
    await expect(row).toContainText(reason!.slice(0, 40))

    // The address is a LINK into the property record, not a row-sized target.
    await expect(row.getByRole('link', { name: EXCEPTION_ADDRESS })).toBeVisible()
  })

  test('leaves out the stop that spread sand, which is the compliant answer', async ({ page }) => {
    // The other half of the claim, and the one an inverted or over-broad predicate would fail. The
    // Jan 14 stop on the SAME property spread sand and its note contains the words "NO SALT" — the
    // exact string that would trip a substring match. It must be absent.
    await page.goto('/board')
    const panel = page.getByRole('region', { name: /no-salt exceptions/i })
    await expect(panel).toBeVisible()

    await expect(
      panel.getByRole('listitem').filter({ hasText: /Sand on the front walk/i }),
      'a compliant sanded stop is on the exception list, so the match is not anchored to the product',
    ).toHaveCount(0)
  })

  test('says a row needs a reason when nobody recorded one', async ({ page }) => {
    // THE ACTIONABLE SHAPE, which the seed deliberately does not contain: the demo shows the good
    // path. Reached by clearing one column on one historical visit and putting it straight back.
    const sql = connect()
    const [before] = await sql<{ id: string; reason: string | null }[]>`
      select v.id, v.no_salt_exception_reason as reason
      from visits v join properties p on p.id = v.property_id
      where p.address_line1 = ${EXCEPTION_ADDRESS} and v.no_salt_exception_reason is not null
      limit 1`
    expect(before, 'no seeded no-salt exception to clear').toBeTruthy()

    try {
      await sql`update visits set no_salt_exception_reason = null where id = ${before!.id}`

      await page.goto('/board')
      const panel = page.getByRole('region', { name: /no-salt exceptions/i })
      const row = panel.getByRole('listitem').filter({ hasText: EXCEPTION_ADDRESS })

      await expect(row).toContainText('Needs a reason')
      await expect(row).toContainText(/No reason recorded/i)
      // It names WHO TO ASK and WHAT THE PROPERTY TAKES — the two facts that turn a row into a phone
      // call rather than a notification.
      await expect(row).toContainText(/Ask Crew/i)
      await expect(row).toContainText(/customer leaves on site/i)
      // And the count above the list, which is what an owner scans first.
      await expect(panel).toContainText(/has no reason recorded/i)
    } finally {
      // RESTORE BEFORE ANY THROW propagates: a failure that left the column null would leave the demo
      // permanently showing an unexplained row, and every later run would blame the seed.
      await sql`update visits set no_salt_exception_reason = ${before!.reason}
                where id = ${before!.id}`
      await sql.end()
    }
  })

  test('the office can record the answer to the phone call, and the row clears', async ({
    page,
  }) => {
    // THE DEFECT THIS PINS, and it is the one that would have shipped. `completeVisit` was the ONLY
    // writer of `no_salt_exception_reason` and `complete` is a terminal status — so the panel said "Ask
    // Crew B" and the answer had nowhere to go. Every unexplained row would have sat on `/board`
    // forever, which is precisely the "permanently unclearable row teaches the office this screen is
    // noise" failure `no-salt-exceptions.ts` argues against in writing.
    //
    // END TO END BECAUSE THAT IS WHERE IT FAILED. The action, the schema and the panel were each
    // self-consistent; what was missing was any writer reachable from the surface that asks for it.
    const sql = connect()
    const [before] = await sql<{ id: string; reason: string | null }[]>`
      select v.id, v.no_salt_exception_reason as reason
      from visits v join properties p on p.id = v.property_id
      where p.address_line1 = ${EXCEPTION_ADDRESS} and v.no_salt_exception_reason is not null
      limit 1`
    expect(before, 'no seeded no-salt exception to clear').toBeTruthy()

    const typed = 'Glaze ice on the walk, sand did nothing. Kept it off the beds.'

    try {
      await sql`update visits set no_salt_exception_reason = null where id = ${before!.id}`

      await page.goto('/board')
      const panel = page.getByRole('region', { name: /no-salt exceptions/i })
      const row = panel.getByRole('listitem').filter({ hasText: EXCEPTION_ADDRESS })
      await expect(row).toContainText('Needs a reason')

      // COLLAPSED UNTIL ASKED FOR. A textarea open on every row would push a season of history past a
      // screen and bury the count an owner scans first.
      const disclosure = row.getByText('Record what they said')
      await expect(disclosure).toBeVisible()
      await disclosure.click()

      await row.getByRole('textbox').fill(typed)
      await row.getByRole('button', { name: /Save the reason/i }).click()

      // THE COLUMN, not the screen — a form that cleared itself would satisfy a visual assertion.
      await expect(async () => {
        const [row2] = await sql<{ reason: string | null }[]>`
          select no_salt_exception_reason as reason from visits where id = ${before!.id}`
        expect(row2?.reason).toBe(typed)
      }).toPass({ timeout: 15_000 })

      // AND THE ROW MOVES GROUPS, which is the point of writing it at all: it stops being work.
      await expect(row).toContainText('Explained')
      await expect(row).toContainText(typed)
      await expect(
        row.getByText('Record what they said'),
        'an explained row still offers to overwrite the reason',
      ).toHaveCount(0)
    } finally {
      await sql`update visits set no_salt_exception_reason = ${before!.reason}
                where id = ${before!.id}`
      await sql.end()
    }
  })

  test('is not reachable by a crew session', async ({ browser }) => {
    // The list names other crews' mistakes across the whole book. `visit:read:all` is crew-forbidden,
    // so `/board` is denied outright — checked end to end because UI hiding protects nothing.
    const context = await browser.newContext({ storageState: '.auth/crew.json' })
    const page = await context.newPage()
    try {
      await page.goto('/board')
      await expect(page).not.toHaveURL(/\/board$/)
      await expect(page.getByRole('region', { name: /no-salt exceptions/i })).toHaveCount(0)
    } finally {
      await context.close()
    }
  })
})
