import postgres from 'postgres'
import { expect, test } from './fixtures'

import { restoreSeededVisits } from './restore-visits'
import { claimSeededDay, releaseSeededDay } from './seeded-day-lock'

// THE TIMESTAMP CORRECTION, DRIVEN THROUGH THE REAL UI INTO THE REAL COLUMN (TURF-059).
//
// WHY THIS FILE HAD TO EXIST, and it is the same gap `completion-payload.test.ts` was written for one
// layer down. That file is a CONTRACT test: it builds the payload the way the component builds it and
// parses it with the schema the action parses it with, deliberately rendering nothing. It cannot see
// whether `VisitActionBar` actually READS the correction the crew entered.
//
// Measured, not assumed: with the correction's three `timestampOverride` lookups deleted from
// `visit-action-bar.tsx` — so a corrected arrival is silently discarded and the tap instant used
// instead — the entire unit suite still passed, 103/103 in that directory. The feature could be
// removed and nothing would go red. That is precisely the vacuous-coverage shape TURF-046 spent a day
// on, arriving through a different door.
//
// The wiring is only observable end to end, because the thing being tested is whether a value the
// crew put into a form survives: draft state → payload → outbox → Server Action → column. Every one of
// those layers has its own passing test and they were all internally consistent.
//
// REAL WRITES, RESTORED, AND UNDER THE SEEDED-DAY LOCK. Same discipline as `crew-size.spec.ts`, for
// the same reason: the seeded day is the demo the owner presents from, and two files mutating it in
// parallel workers is the race `seeded-day-lock.ts` documents.
//
// Deliberately raw `postgres` rather than the Drizzle client: that module is `server-only` and carries
// the hot-reload pool singleton, neither of which belongs in a Playwright worker.

function connect() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set; this spec performs real writes.')
  return postgres(url, { max: 1, onnotice: () => {} })
}

type Costing = {
  status: string
  arrivalAt: string | null
  departureAt: string | null
  laborHours: string | null
  crewSize: number | null
}

async function readCosting(visitId: string): Promise<Costing | null> {
  const sql = connect()
  try {
    const rows = await sql`
      select status, arrival_at, departure_at, labor_hours, crew_size
      from visits where id = ${visitId}
    `
    const row = rows[0]
    if (row === undefined) return null
    return {
      status: String(row.status),
      arrivalAt: row.arrival_at === null ? null : new Date(row.arrival_at as string).toISOString(),
      departureAt:
        row.departure_at === null ? null : new Date(row.departure_at as string).toISOString(),
      laborHours: row.labor_hours === null ? null : String(row.labor_hours),
      crewSize: row.crew_size === null ? null : Number(row.crew_size),
    }
  } finally {
    await sql.end()
  }
}

test.describe.configure({ mode: 'serial' })

test.describe('arrival time correction', () => {
  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) >= 1000,
    'the correction is a crew-screen control; field-mobile holds the crew session',
  )

  test.beforeAll(async () => {
    await claimSeededDay()
  })

  test.afterAll(async () => {
    // Restore BEFORE releasing, so a sibling file never observes this file's residue.
    await restoreSeededVisits()
    await releaseSeededDay()
  })

  test.afterEach(async ({ page }) => {
    // The correction lives in the persisted draft keyed by visit id, so a leftover value would
    // pre-set the form for whatever runs next in this worker.
    await page.evaluate(() => window.localStorage.clear()).catch(() => {})
    await restoreSeededVisits()
  })

  test('a corrected arrival reaches the arrival_at column, not the tap instant', async ({ page }) => {
    await page.goto('/today')

    const bar = page.getByTestId('visit-action-bar')
    await expect(bar).toBeVisible()
    // `data-visit-id` appears only once the bar is ACTIONABLE — the shell renders first while the
    // outbox is still being read.
    await expect.poll(async () => bar.getAttribute('data-visit-id'), { timeout: 15_000 }).not.toBeNull()
    const visitId = await bar.getAttribute('data-visit-id')

    // A stop may need starting first: completing from `scheduled` is not a legal transition.
    const start = page.getByRole('button', { name: /^Start$/ })
    if (await start.isVisible().catch(() => false)) {
      await start.click()
      await expect
        .poll(async () => (await readCosting(visitId!))?.status, { timeout: 20_000 })
        .toBe('in_progress')
      await page.reload()
    }

    // OPEN THE DISCLOSURE IF IT IS COLLAPSED. It is pre-expanded only when arrival is absent; on a
    // started stop arrival exists, so the crew reaches it through the link.
    const adjust = page.getByRole('button', { name: /Adjust times/i })
    if (await adjust.isVisible().catch(() => false)) {
      await adjust.click()
    }
    await expect(page.getByRole('heading', { name: /When did you arrive/i })).toBeVisible()

    // Pick a delta far enough from "now" that the tap instant could never produce it by accident —
    // 2 hours, the largest preset. A 15-minute pick would be within the noise of a slow test run.
    const twoHours = page.getByRole('button', { name: /^2 hr$/ })
    await expect(twoHours).toBeVisible()
    await twoHours.click()

    // THE SELECTED STATE IS AUDIBLE, not colour-only. Asserted because this is a crew screen and
    // docs/standards.md § Accessibility is binding here.
    await expect(twoHours).toHaveAttribute('aria-pressed', 'true')

    const tapAt = Date.now()
    await page.getByRole('button', { name: /^Complete$/ }).click()

    await expect
      .poll(async () => (await readCosting(visitId!))?.status, { timeout: 20_000 })
      .toBe('complete')

    const stored = await readCosting(visitId!)
    expect(stored?.arrivalAt).not.toBeNull()

    // THE ASSERTION THE WHOLE FILE EXISTS FOR. The stored arrival must be roughly two hours before
    // the tap, which is only true if the correction survived every layer. If the override is ignored,
    // arrival is the tap instant (or the Start instant) and this gap collapses.
    const arrivalMs = new Date(stored!.arrivalAt!).getTime()
    const gapMinutes = (tapAt - arrivalMs) / 60_000
    expect(gapMinutes).toBeGreaterThan(100)
    expect(gapMinutes).toBeLessThan(140)

    // AND THE LABOR HOURS WERE RECOMPUTED FOR THE NEW SPAN. This is the trap the server contract was
    // built around: sending timestamps without adjusting hours either violates
    // `visits_labor_hours_reconcile` or silently stores a figure that no longer reconciles with its
    // own timestamps. A ~2 hour span means hours must be at least the span, times crew size.
    const hours = Number(stored!.laborHours)
    expect(Number.isFinite(hours)).toBe(true)
    expect(hours).toBeGreaterThanOrEqual(1.5 * (stored!.crewSize ?? 1))
  })

  test('the one-tap path is unchanged when the correction is never opened', async ({ page }) => {
    // THE FAILURE MODE THE TICKET NAMES AS MOST LIKELY: if correction becomes a gate, crews tap the
    // first preset at every stop to clear it and every arrival becomes a lie by 15 minutes. So the
    // untouched path must still complete, with the instants it uses today.
    await page.goto('/today')

    const bar = page.getByTestId('visit-action-bar')
    await expect(bar).toBeVisible()
    await expect.poll(async () => bar.getAttribute('data-visit-id'), { timeout: 15_000 }).not.toBeNull()
    const visitId = await bar.getAttribute('data-visit-id')

    const start = page.getByRole('button', { name: /^Start$/ })
    if (await start.isVisible().catch(() => false)) {
      await start.click()
      await expect
        .poll(async () => (await readCosting(visitId!))?.status, { timeout: 20_000 })
        .toBe('in_progress')
      await page.reload()
    }

    // Deliberately touching nothing in the correction form.
    const tapAt = Date.now()
    await page.getByRole('button', { name: /^Complete$/ }).click()

    await expect
      .poll(async () => (await readCosting(visitId!))?.status, { timeout: 20_000 })
      .toBe('complete')

    const stored = await readCosting(visitId!)
    // Departure is the tap instant, within a generous window for the outbox round trip.
    const departureMs = new Date(stored!.departureAt!).getTime()
    expect(Math.abs(departureMs - tapAt)).toBeLessThan(120_000)
  })
})
