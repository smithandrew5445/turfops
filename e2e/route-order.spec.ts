import postgres from 'postgres'
import { expect, test } from './fixtures'

import { businessLocalDate } from '../src/lib/datetime'
import { withSeededDayLock } from './seeded-day-lock'

// REORDERING TODAY'S ROUTE, END TO END (TURF-068).
//
// WHY THIS SPEC AND NOT MORE UNIT TESTS. `route-order-view-model.test.ts` proves the swap arithmetic
// exhaustively with no browser. Three things it structurally cannot see, and each is a defect this
// project has actually shipped:
//
//   1. THE READ HONOURING THE WRITE. The whole feature is one `nulls last` clause in one ORDER BY
//      (src/db/queries/todays-route.ts). Get it wrong and the buttons still work, the action still
//      returns ok, and the order simply does not change — a green test suite over a dead feature.
//   2. THE CREW SCREEN SEEING IT. The office reorders; the crew drives. `revalidatePath('/today')`
//      is the only thing connecting them, and a missing revalidate is invisible from the board.
//   3. ONE CREW'S REORDER NOT MOVING ANOTHER'S. The action scopes by `crew_id`; nothing in a unit
//      test exercises that against two crews' rows in one table.
//
// MUTATES THE SEEDED DAY, so it takes the cross-file lock and restores `display_sequence` to null in
// `afterEach`. Restoring to NULL rather than to a snapshot is correct and not laziness: null is the
// seeded state — the seed never writes this column — so "put it back" and "set it to null" are the
// same instruction, and a snapshot would be a second source of truth that could drift.

function connect() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set; the route-order spec reads seeded rows.')
  return postgres(url, { max: 1, onnotice: () => {} })
}

/** The crew's stop addresses in the order the app would render them, read straight from the database. */
async function orderFor(crewName: string): Promise<readonly string[]> {
  const sql = connect()
  try {
    const rows = await sql<{ addr: string }[]>`
      -- The ADDRESS AND THE SERVICE, because an address is no longer unique on a day. 1418 Kestrel Ridge Ln
      -- now has both a mow and a grub-control treatment today, so an address-only projection made two
      -- distinct stops indistinguishable — and the crew-screen assertion below, which locates stops by
      -- searching rendered text, found the same offset for both and reported the reorder as failed.
      select p.address_line1 || ' (' || v.service_type || ')' as addr
      from visits v
      join properties p on p.id = v.property_id
      join divisions d on d.id = v.division_id
      join crews c on c.id = v.crew_id
      where v.scheduled_date = ${businessLocalDate()}
        and c.name = ${crewName}
        and v.deleted_at is null
        and v.status <> 'canceled'
      order by d.sort_order asc, v.display_sequence asc nulls last,
               p.route_sort_order asc, p.address_line1 asc, v.id asc`
    return rows.map((row) => row.addr)
  } finally {
    await sql.end()
  }
}

/**
 * ONE CREW'S STOP LIST, scoped by the `<ol aria-labelledby="crew-crew-a">` the column renders.
 *
 * NOT `getByRole('region').filter({ hasText: 'Crew A' })`, which is what I reached for first and which
 * matches NOTHING: the crew panel is a `<Panel>` div with no landmark role, so the only two regions on
 * the board are elsewhere on the page. Scoping to the list is also stricter than scoping to a panel —
 * it cannot accidentally include a button from the held-accounts worklist above.
 */
function crewList(page: import('@playwright/test').Page, crewName: string) {
  return page.getByRole('list', {
    name: crewName,
  })
}

/**
 * Put `display_sequence` back to null — the seeded state, since the seed never writes this column.
 *
 * TWO THINGS HERE ARE SCAR TISSUE, both from one `PostgresError: deadlock detected` in a full-suite
 * run, on the ONE test in this file that never reorders anything:
 *
 *  1. **It only touches rows that are actually set.** The original updated every visit on today's
 *      date unconditionally, so it took row locks on stops that other specs — `crew-size`,
 *      `offline-queue`, `timestamp-correction` — were mid-way through updating. Two writers grabbing
 *      the same rows in different orders is a textbook deadlock, and it surfaced as a failure in the
 *      cleanup rather than in any assertion, which is the confusing part.
 *  2. **It runs inside the seeded-day lock.** An `afterEach` outside the mutex is not covered by it,
 *      so the cleanup could fire while another file held the day.
 *
 * `where display_sequence is not null` also makes this a no-op for the disabled-state test, which is
 * read-only and had no business taking write locks at all.
 */
/** `'1418 Kestrel Ridge Ln (mowing)'` -> `'1418 Kestrel Ridge Ln'`, for matching against rendered page text. */
function bareAddress(labelled: string): string {
  return labelled.replace(/ \([a-z_]+\)$/, '')
}

/** `'1418 Kestrel Ridge Ln (mowing)'` -> `'mowing'`. The half that tells two stops at one address apart. */
function serviceOf(labelled: string): string {
  return /\(([a-z_]+)\)$/.exec(labelled)?.[1] ?? ''
}

async function clearSequences(): Promise<void> {
  await withSeededDayLock(async () => {
    const sql = connect()
    try {
      await sql`
        update visits set display_sequence = null
        where scheduled_date = ${businessLocalDate()} and display_sequence is not null`
    } finally {
      await sql.end()
    }
  })
}

test.describe('reordering today’s route', () => {
  // SERIAL WITHIN THIS FILE, AND THE LOCK ACROSS FILES. Both are needed and they solve different
  // halves of the same race.
  //
  // `withSeededDayLock` excludes OTHER spec files from the seeded day (see seeded-day-lock.ts — it
  // exists because `mode: 'serial'` is file-scoped and does nothing across workers). What it cannot
  // do is order two tests in THIS file: `fullyParallel: true` runs them concurrently, both reorder
  // Crew A, and each takes the lock in turn — so the second reads a `before` order the first has
  // already changed, or the `afterEach` null-out lands between another test's write and its read.
  //
  // Measured rather than assumed: this file passed 6/6 in isolation and failed the same test in the
  // full suite, which is the signature of contention rather than a bug in the feature.
  test.describe.configure({ mode: 'serial' })

  // Office-only: `visit:write:schedule` is what creates, reschedules and now re-sequences work.
  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) < 1000,
    'the board is an office screen; office-desktop holds the office session',
  )

  test.afterEach(async () => {
    await clearSequences()
  })

  test('moving a stop later changes the order the CREW screen shows', async ({ page, browser }) => {
    await withSeededDayLock(async () => {
      const before = await orderFor('Crew A')
      expect(
        before.length,
        'the seeded day needs at least three Crew A stops for a reorder to be meaningful',
      ).toBeGreaterThanOrEqual(3)

      await page.goto('/board')

      // MOVE AT THE FIRST ADDRESS BOUNDARY, not blindly at position 1.
      //
      // The naive version clicked the first row's "later" button, which stopped working the day two
      // services landed at one address: Kestrel Ridge holds today's first two stops (a mow and a
      // grub-control treatment), so swapping them changes the order in the database and changes
      // NOTHING observable in the rendered route — the same address either way. That surfaced as
      // `expected 127 to be less than 127`, which reads as a broken reorder rather than a test whose
      // subject had moved.
      //
      // My first fix skipped the test in that case. That was worse: the one assertion proving the
      // office's reorder reaches the crew screen quietly stopped covering anything, which is exactly
      // the vacuous-pass shape this suite keeps having to defend against. So instead it finds a swap
      // that IS observable, and fails loudly if the day contains none.
      const boundary = before.findIndex(
        (stop, index) => index > 0 && bareAddress(stop) !== bareAddress(before[index - 1]!),
      )
      expect(
        boundary,
        'no two ADJACENT stops on today’s route have different addresses, so no reorder is observable in rendered text',
      ).toBeGreaterThan(0)

      // `boundary - 1` is the row whose "later" button swaps it with the differing address at
      // `boundary`. Both indices are within the crew's list by construction.
      await crewList(page, 'Crew A')
        .getByRole('button', { name: 'Move this stop later' })
        .nth(boundary - 1)
        .click()

      // THE DATABASE, not the rendered board. Asserting the board would pass against a component
      // that reorders its own array client-side without persisting anything.
      await expect(async () => {
        const after = await orderFor('Crew A')
        expect(after[boundary - 1]).toBe(before[boundary])
        expect(after[boundary]).toBe(before[boundary - 1])
      }).toPass({ timeout: 10_000 })

      // AND THE CREW SCREEN, which is the point of the feature. `/today` is a separate route with a
      // separate query; a reorder the crew cannot see is the feature failing silently.
      //
      // A REAL CREW CONTEXT, not this test's office session. `/today` is allowed for office
      // deliberately (a working owner runs a route), but the office user is on no crew, so their
      // visit scope resolves to `kind: 'none'` and the route renders EMPTY — 42 characters of shell.
      // My first version read `body` from the office page and got -1 for both addresses, which
      // "proved" the order was wrong when it had never rendered a route at all.
      const swapped = await orderFor('Crew A')
      const crewContext = await browser.newContext({ storageState: '.auth/crew.json' })
      try {
        const crewPage = await crewContext.newPage()
        await crewPage.goto('/today')
        // AWAIT THE ROUTE BEFORE READING TEXT. `innerText` on a still-streaming page returns the
        // skeleton, and a skeleton contains neither address — so the assertion would fail with two
        // -1s and blame the ordering rather than the wait.
        await expect(crewPage.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 })

        // THE ROUTE SHEET, AS AN ORDERED LIST — not a text-offset search, which is where two earlier
        // versions of this assertion went wrong.
        //
        // `indexOf` on the page body finds the FIRST occurrence of an address anywhere, and this screen
        // renders each stop in up to three places (the current card, "Up next", and the route sheet).
        // So once Kestrel Ridge had two stops today, offsets stopped corresponding to route position at all:
        // the swap was correct in the database and the comparison still failed, blaming the feature.
        //
        // The sheet is the thing that actually shows route order, it is a `<nav>` of links in order,
        // and each link names its address AND its service — which is what distinguishes two stops at
        // one address. Comparing positions in THAT list is the assertion this test always meant.
        // THE TOGGLE ONLY EXISTS AT NARROW WIDTHS. This context is created here rather than inherited,
        // so it defaults to the project's DESKTOP viewport, where the route pane is pinned open and
        // there is no `Route` button to click — clicking it hung the test to a 30s timeout, which
        // presented as a failure of the reorder rather than of the setup.
        //
        // Given an explicit phone viewport (which is what a crew actually holds), the toggle is there.
        await crewPage.setViewportSize({ width: 430, height: 900 })
        await crewPage.reload()
        await expect(crewPage.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 })
        await crewPage.getByRole('button', { name: /^Route$/ }).click()
        const sheet = crewPage.getByRole('navigation', { name: /All stops today/i })
        await expect(sheet).toBeVisible()

        const rendered = await sheet.getByRole('link').allInnerTexts()
        const positionOf = (labelled: string): number =>
          rendered.findIndex(
            (text) =>
              text.includes(bareAddress(labelled)) &&
              text.toLowerCase().includes(serviceOf(labelled)),
          )

        const firstPosition = positionOf(swapped[boundary - 1]!)
        const secondPosition = positionOf(swapped[boundary]!)
        expect(firstPosition, 'the swapped stop is not in the crew route sheet').toBeGreaterThanOrEqual(
          0,
        )
        expect(
          firstPosition,
          'the crew route sheet still lists the stops in the old order, so the reorder did not reach it',
        ).toBeLessThan(secondPosition)
      } finally {
        await crewContext.close()
      }
    })
  })

  test('reordering one crew leaves the other crew’s order untouched', async ({ page }) => {
    await withSeededDayLock(async () => {
      const crewBBefore = await orderFor('Crew B')
      test.skip(crewBBefore.length < 2, 'the seeded day has no second crew to compare against')

      await page.goto('/board')
      await crewList(page, 'Crew A').getByRole('button', { name: 'Move this stop later' }).first().click()

      await expect(async () => {
        expect(await orderFor('Crew B')).toEqual(crewBBefore)
      }).toPass({ timeout: 10_000 })
    })
  })

  test('the first stop cannot move earlier and the last cannot move later', async ({ page }) => {
    await page.goto('/board')

    const up = crewList(page, 'Crew A').getByRole('button', { name: 'Move this stop earlier' })
    const down = crewList(page, 'Crew A').getByRole('button', { name: 'Move this stop later' })

    // A REAL `disabled` ATTRIBUTE, not a greyed-out button that POSTs. This is what keeps a keyboard
    // user from tabbing to a control that cannot act, and what makes the first row honest.
    await expect(up.first()).toBeDisabled()
    await expect(down.last()).toBeDisabled()
    // And the inverse, so the assertion above is not passing because everything is disabled.
    await expect(down.first()).toBeEnabled()
    await expect(up.last()).toBeEnabled()
  })

  test('a crew device cannot reach the reorder controls', async ({ browser }) => {
    // `visit:write:schedule` is office-only, and the reason is not access control alone: the crew
    // reads the route, dispatch sets it. A tablet that can re-sequence its own day is the opposite of
    // the decision recorded in TURF-068.
    const context = await browser.newContext({ storageState: '.auth/crew.json' })
    const page = await context.newPage()
    await page.goto('/board')

    await expect(page.getByRole('button', { name: 'Move this stop later' })).toHaveCount(0)

    await context.close()
  })
})
