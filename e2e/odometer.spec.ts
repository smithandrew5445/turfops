import postgres from 'postgres'
import { expect, test } from './fixtures'

import { businessLocalDate } from '../src/lib/datetime'

// THE ODOMETER PROMPT, END TO END (TURF-060): open the crew screen, type a reading, and read what
// Postgres actually holds.
//
// WHY THIS SPEC EXISTS RATHER THAN MORE UNIT TESTS. `odometer-prompt-state.test.ts` proves every
// decision — when the prompt shows, what it prefills, what it refuses — and
// `equipment-logs.schema.test.ts` proves the boundary. Both are fully compatible with a prompt that
// never renders, an input whose `onChange` is unwired, or an enqueue that names a target the sender
// cannot dispatch. THE HANDOFF'S OWN LESSON, twice earned: "test the path, not a layer."
//
// It is also the only test that can see the thing that made this feature hard to verify by hand: the
// prompt is ABSENT from the server HTML by design (`isReady` is false during SSR, so the crew never
// sees a state derived from a queue nobody has read yet). A curl against /today therefore finds
// nothing, which looks exactly like a broken feature and is not. Only a real browser that hydrates
// can tell those two apart.
//
// REAL WRITES, CLEANED UP AFTERWARDS. Unlike the visit specs there is no seeded row to restore: the
// seed deliberately stops at YESTERDAY (see src/db/seed/equipment.ts), so TODAY's row is one this
// test creates and must delete. Deleting only today's row for the seeded truck leaves the five
// seeded days untouched.
//
// NO SEEDED-DAY LOCK, deliberately, unlike crew-size.spec.ts and offline-queue.spec.ts. Those two
// mutate `visits` on the seeded route, which is shared state under `fullyParallel`. This one writes
// only to `equipment_daily_logs` for `(truck, today)` — a row no other spec touches and one the seed
// does not create — so there is nothing to serialize against. It DOES read the route's closed-stop
// count, which the sibling specs mutate, which is why the assertions below never depend on that
// count being any particular number: only on the prompt being reachable.
//
// Deliberately raw `postgres` rather than the Drizzle client: that module is `server-only` and
// carries the hot-reload pool singleton, neither of which belongs in a Playwright worker.

function connect() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set; the odometer spec performs real writes.')
  return postgres(url, { max: 1, onnotice: () => {} })
}

type StoredReading = {
  startMiles: number | null
  endMiles: number | null
  startSource: string | null
  endSource: string | null
  category: string
}

/** Today's row for the crew's truck, or null when nothing has been recorded — the seeded state. */
async function readTodaysReading(): Promise<StoredReading | null> {
  const sql = connect()
  try {
    // Resolved by JOINING the open assignment rather than by hardcoding a seeded uuid. `seedId` is
    // derived, and the crew's truck is whichever machine `crew_equipment_assignments` says it is —
    // hardcoding would make this spec pass against the wrong truck if the seed ever changed.
    const rows = await sql`
      select l.odometer_start_miles, l.odometer_end_miles,
             l.odometer_start_source, l.odometer_end_source, l.equipment_category
      from equipment_daily_logs l
      join crew_equipment_assignments a on a.equipment_id = l.equipment_id
      where l.log_date = ${businessLocalDate()}
        and a.released_on is null
        and a.crew = 'Crew A'
    `
    const row = rows[0]
    if (row === undefined) return null
    return {
      startMiles: row.odometer_start_miles === null ? null : Number(row.odometer_start_miles),
      endMiles: row.odometer_end_miles === null ? null : Number(row.odometer_end_miles),
      startSource: row.odometer_start_source === null ? null : String(row.odometer_start_source),
      endSource: row.odometer_end_source === null ? null : String(row.odometer_end_source),
      category: String(row.equipment_category),
    }
  } finally {
    await sql.end()
  }
}

/** Remove only TODAY's row. The five seeded days (ending yesterday) are left exactly as seeded. */
async function deleteTodaysReading(): Promise<void> {
  const sql = connect()
  try {
    await sql`delete from equipment_daily_logs where log_date = ${businessLocalDate()}`
  } finally {
    await sql.end()
  }
}

test.describe.configure({ mode: 'serial' })

test.describe('the crew records a day’s odometer reading', () => {
  // Crew-only: the prompt is a crew screen control, and field-mobile holds the crew session.
  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) >= 1000,
    'the odometer prompt is a crew-screen control; field-mobile holds the crew session',
  )

  test.beforeEach(async () => {
    // BEFORE, not only after. A previous failed run that wrote a row would otherwise make this test
    // start against a filled form — so it would assert the correction path while believing it was
    // asserting the first-entry path, and report a pass for behaviour it never exercised.
    await deleteTodaysReading()
  })

  test.afterEach(async ({ page }) => {
    await deleteTodaysReading()
    // The outbox is IndexedDB on the device. A queued reading left behind would flush during whatever
    // runs next in this worker and re-create the row this test just deleted.
    await page
      .evaluate(() => indexedDB.deleteDatabase('turfops-outbox'))
      .catch(() => {})
  })

  test('appears once a stop is closed, prefilled from the truck’s last reading', async ({
    page,
  }) => {
    await page.goto('/today')

    // A RETRYING ASSERTION, NOT `.count()`. The prompt is absent from the server HTML on purpose and
    // appears only after the outbox has been read — trap 13 in the handoff exactly: `.count()` does
    // not retry, so it would sample the pre-hydration DOM and report zero.
    const prompt = page.getByRole('region', { name: /odometer/i })
    await expect(prompt).toBeVisible()

    // THE PREFILL, WHICH IS THE WHOLE JUSTIFICATION FOR KEEPING A START COLUMN. The seed's last
    // reading is yesterday's end; start must open holding it so the foreman edits a digit rather than
    // typing six with gloves on.
    //
    // Read from the DATABASE rather than hardcoded as 112340: the seeded figure is one edit away from
    // making this spec a maintenance chore, and a test that restates a constant proves only that two
    // copies of it match.
    const sql = connect()
    const previous = await sql`
      select odometer_end_miles from equipment_daily_logs
      where log_date < ${businessLocalDate()}
      order by log_date desc limit 1
    `
    await sql.end()
    const previousEnd = String(previous[0]?.odometer_end_miles ?? '')
    expect(previousEnd, 'the seed should carry a reading before today to prefill from').not.toBe('')

    await expect(prompt.getByLabel(/start of day/i)).toHaveValue(previousEnd)
    // And the END is deliberately blank — it is the number being read off the dash right now, and a
    // guess in that box would be stored as a measurement.
    await expect(prompt.getByLabel(/end of day/i)).toHaveValue('')
  })

  test('a typed reading reaches the column, with its source and category', async ({ page }) => {
    await page.goto('/today')
    const prompt = page.getByRole('region', { name: /odometer/i })
    await expect(prompt).toBeVisible()

    const start = prompt.getByLabel(/start of day/i)
    const end = prompt.getByLabel(/end of day/i)

    await start.fill('112340')
    await end.fill('112398')

    // THE DAY, SHOWN BACK. Not stored (ADR-0014 refuses a `miles_driven` column) but rendered, because
    // "58 miles" looks right and "58,000 miles" does not — it is the cheapest transposition check
    // there is, and it must actually appear or it is checking nothing.
    await expect(prompt.getByText(/58 miles today/i)).toBeVisible()

    await prompt.getByRole('button', { name: /save reading/i }).click()

    // The write is ENQUEUED and flushed, so the row appears asynchronously. `expect.poll` rather than
    // a fixed wait: the queue drains on its own schedule and a sleep would be either flaky or slow.
    await expect
      .poll(async () => (await readTodaysReading())?.endMiles ?? null, {
        message: 'the queued odometer reading never reached equipment_daily_logs',
        timeout: 15_000,
      })
      .toBe(112_398)

    const stored = await readTodaysReading()
    expect(stored?.startMiles).toBe(112_340)
    // SOURCE IS `manual`, and it is not decoration: telematics will write to these same columns later
    // (the enum's second value is reserved for it), so a reading whose provenance is unrecorded cannot
    // be audited once both writers exist.
    expect(stored?.startSource).toBe('manual')
    expect(stored?.endSource).toBe('manual')
    // The category is written from the EQUIPMENT ROW, never from the client — the composite FK
    // `(equipment_id, equipment_category)` means a caller-supplied one could only agree or lie.
    expect(stored?.category).toBe('truck')
  })

  test('submitting twice updates the one row rather than creating a second', async ({ page }) => {
    // THE IDEMPOTENCE THAT MAKES THIS SAFE TO QUEUE AT ALL. `unique (equipment_id, log_date)` turns the
    // write into an upsert, so a double tap at a spinner — or an offline replay — lands on one row.
    // Asserted against a COUNT, because "the value is right" is true of a duplicate pair as well.
    await page.goto('/today')
    const prompt = page.getByRole('region', { name: /odometer/i })
    await expect(prompt).toBeVisible()

    await prompt.getByLabel(/end of day/i).fill('112390')
    await prompt.getByRole('button', { name: /save reading/i }).click()

    await expect
      .poll(async () => (await readTodaysReading())?.endMiles ?? null, { timeout: 15_000 })
      .toBe(112_390)

    // Correct it, the way a foreman who misread the dash would.
    await prompt.getByRole('button', { name: /change/i }).click()
    await prompt.getByLabel(/end of day/i).fill('112398')
    await prompt.getByRole('button', { name: /update reading/i }).click()

    await expect
      .poll(async () => (await readTodaysReading())?.endMiles ?? null, { timeout: 15_000 })
      .toBe(112_398)

    const sql = connect()
    const rows = await sql`
      select count(*)::int as n from equipment_daily_logs where log_date = ${businessLocalDate()}
    `
    await sql.end()
    expect(rows[0]?.n, 'the second submission created a duplicate row').toBe(1)
  })

  test('never blocks the crew: Complete still works with the prompt untouched', async ({ page }) => {
    // THE MOST IMPORTANT ASSERTION IN THIS FILE, and the one a unit test cannot make. The ticket's
    // named failure is a prompt that becomes a gate — a crew locked out at 6pm over a dash reading
    // works on paper and enters everything badly from memory. So the action bar must be reachable and
    // usable while the prompt is on screen and empty.
    await page.goto('/today')
    await expect(page.getByRole('region', { name: /odometer/i })).toBeVisible()

    // The action bar's controls are hit-testable, not merely present: a fixed overlay that covered
    // them would satisfy `toBeVisible` and still make the screen unusable, which is precisely the
    // failure mode of adding a bottom-anchored panel above a bottom-anchored bar.
    const actionBar = page.getByRole('button', { name: /^(complete|start|skip)/i }).first()
    await expect(actionBar).toBeEnabled()
    const box = await actionBar.boundingBox()
    expect(box, 'the action bar has no layout box — the odometer panel may have displaced it').not.toBeNull()

    if (box !== null) {
      // The element at the button's own centre must BE the button (or inside it). If the odometer panel
      // overlapped it, this would resolve to the panel instead.
      const isTopmost = await actionBar.evaluate((node, point) => {
        const hit = document.elementFromPoint(point.x, point.y)
        return hit !== null && (node === hit || node.contains(hit) || hit.contains(node))
      }, { x: box.x + box.width / 2, y: box.y + box.height / 2 })

      expect(isTopmost, 'the odometer prompt is covering the action bar').toBe(true)
    }
  })
})

test.describe('the odometer prompt shares the stop screen rather than covering it', () => {
  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) >= 1000,
    'the odometer prompt is a crew-screen control; field-mobile holds the crew session',
  )

  test('no stop control sits underneath the prompt at any scroll position (TURF-077)', async ({
    page,
  }) => {
    // THE DEFECT THIS GUARDS: the prompt was `fixed` above the action bar, so on a phone it hovered
    // over whichever stop control scrolled beneath it — the materials capture, usually — until it was
    // dismissed. Every other spec still passed, because Playwright scrolls a target into a spot where
    // it is clickable before clicking it. So this samples SEVERAL scroll positions and asks, at each,
    // whether any control outside the prompt intersects the prompt's box.
    await page.goto('/today')
    const prompt = page.getByRole('region', { name: /odometer/i })
    await expect(prompt).toBeVisible()

    const scrollHeight = await page.evaluate(() => document.documentElement.scrollHeight)
    const viewportHeight = page.viewportSize()?.height ?? 800
    const stops = [0, 0.25, 0.5, 0.75, 1].map((fraction) =>
      Math.round(Math.max(0, scrollHeight - viewportHeight) * fraction),
    )

    for (const y of stops) {
      await page.evaluate((top) => window.scrollTo(0, top), y)
      const covered = await prompt.evaluate((panel) => {
        const a = panel.getBoundingClientRect()
        const controls = document.querySelectorAll<HTMLElement>(
          '#field-main button, #field-main input, #field-main select, #field-main textarea, #field-main a',
        )
        return [...controls]
          .filter((control) => !panel.contains(control))
          .filter((control) => {
            const b = control.getBoundingClientRect()
            if (b.width === 0 || b.height === 0) return false
            return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
          })
          .map((control) => control.textContent?.trim() || control.getAttribute('aria-label') || control.tagName)
      })
      expect(covered, `at scrollY=${y} the odometer prompt overlaps: ${covered.join(', ')}`).toEqual([])
    }
  })
})
