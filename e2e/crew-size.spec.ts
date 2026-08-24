import postgres from 'postgres'
import { expect, test } from '@playwright/test'

import { businessLocalDate } from '../src/lib/datetime'
import { restoreSeededVisits } from './restore-visits'

// THE CREW-SIZE STEPPER, END TO END (TURF-020): tap it, complete the stop, and read what Postgres
// actually holds.
//
// WHY THIS SPEC EXISTS RATHER THAN ANOTHER UNIT TEST. The bug it covers was that `VisitActionBar`'s
// completion payload had no `crewSize` while `completeVisitSchema` required one, so EVERY crew
// completion was rejected at the Server Action with 'Crew size must be a number.' — an error about a
// control that did not exist. `completion-payload.test.ts` now pins that contract cheaply and would
// have caught it. This spec covers what that one structurally cannot: that the stepper the crew taps
// is wired to the payload at all, and that the number arriving in the column is the number they
// chose.
//
// Those are different claims. The contract test asserts the payload SHAPE is acceptable; a passing
// shape test is fully compatible with a stepper whose `onClick` does nothing, or one whose value
// never reaches `buildPayload`. Only a real tap through a real browser into a real column closes
// that gap.
//
// AND IT ASSERTS THE ARITHMETIC WHERE IT MATTERS. `labor_hours` must be the span times the headcount:
// three people for an hour is 3.00, not 1.00. That is the unauditable number the whole ticket was
// filed about, and `visits_labor_hours_reconcile` is the constraint that would reject the write if
// this were wrong — which is itself worth exercising, because a mock cannot see a check constraint.
//
// REAL WRITES, RESTORED AFTERWARDS. Same discipline as offline-queue.spec.ts and for the same reason:
// the seeded day is the demo the owner presents from and is deliberately mid-route. `crew_size` is in
// restore-visits.ts's MUTABLE_COLUMNS, so a completion here is undone exactly.
//
// Deliberately raw `postgres` rather than the Drizzle client: that module is `server-only` and
// carries the hot-reload pool singleton, neither of which belongs in a Playwright worker.

function connect() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set; the crew-size spec performs real writes.')
  return postgres(url, { max: 1, onnotice: () => {} })
}

/** What the column actually holds for one visit, after the write has landed. */
type Costing = {
  status: string
  crewSize: number | null
  laborHours: string | null
  /** The stored span, so the labor-hours assertion can be derived from the row rather than guessed
   *  from how long the test took. See the note at that assertion. */
  arrivalAt: string | null
  departureAt: string | null
}

async function readCosting(visitId: string): Promise<Costing | null> {
  const sql = connect()
  try {
    const rows = await sql`
      select status, crew_size, labor_hours, arrival_at, departure_at
      from visits where id = ${visitId}
    `
    const row = rows[0]
    if (row === undefined) return null
    return {
      status: String(row.status),
      crewSize: row.crew_size === null ? null : Number(row.crew_size),
      laborHours: row.labor_hours === null ? null : String(row.labor_hours),
      arrivalAt: row.arrival_at === null ? null : new Date(row.arrival_at as string).toISOString(),
      departureAt:
        row.departure_at === null ? null : new Date(row.departure_at as string).toISOString(),
    }
  } finally {
    await sql.end()
  }
}

test.describe.configure({ mode: 'serial' })

test.describe('crew size makes labor hours auditable', () => {
  // Crew-only: the stepper is a crew screen control, and field-mobile holds the crew session.
  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) >= 1000,
    'the crew-size stepper is a crew-screen control; field-mobile holds the crew session',
  )

  // NO `beforeAll` SNAPSHOT ANY MORE (TURF-046). This file and `offline-queue.spec.ts` mutate the same
  // seeded rows from different files, therefore different parallel workers, so each snapshot could
  // capture the other's in-flight write as "the original" and restore it permanently. It did exactly
  // that. The restore now reads `src/db/seed/data.ts` instead of the database.
  test.afterAll(async () => {
    // Runs even when a test fails, which is the case that matters: a failed run must not be the one
    // that eats the seeded route.
    await restoreSeededVisits()
  })

  test.afterEach(async ({ page }) => {
    // The draft lives in localStorage keyed by visit id, so a leftover crew size would pre-set the
    // stepper for whatever runs next in this worker — which is how a test quietly stops testing.
    await page.evaluate(() => window.localStorage.clear()).catch(() => {})
  })

  test('the stepper is a stepper: no text input, and two large targets', async ({ page }) => {
    await page.goto('/today')

    const panel = page.getByRole('region', { name: /how many on this stop/i })
    await expect(panel).toBeVisible()

    // THE FIELD-SCOUT REQUIREMENT, ASSERTED RATHER THAN TRUSTED: "on a crew screen it is a stepper,
    // not a text field (typing with wet gloves does not happen)". A number input would also raise the
    // OS keypad over the bottom of the screen, which is where the action bar lives.
    await expect(panel.locator('input')).toHaveCount(0)

    const fewer = panel.getByRole('button', { name: /one fewer person/i })
    const more = panel.getByRole('button', { name: /one more person/i })
    await expect(more).toBeVisible()

    // 64px targets — the touch-xl token, same as Complete. Measured rather than asserted against a
    // class name, because the class is styling and may legitimately change while the requirement
    // (a gloved thumb can hit it) may not.
    const box = await more.boundingBox()
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(60)
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(60)

    // At the floor, "one fewer" is disabled rather than absent: a control that vanishes at the edge
    // moves the other one under the thumb between taps.
    const initial = Number((await panel.locator('p[aria-live] span').first().textContent()) ?? '0')
    if (initial === 1) await expect(fewer).toBeDisabled()
  })

  test('the count the crew taps is the count Postgres stores, and labor hours reflect it', async ({
    page,
  }) => {
    await page.goto('/today')

    const bar = page.getByTestId('visit-action-bar')
    await expect(bar).toBeVisible()

    // POLLED, NOT READ ONCE. `data-visit-id` is set only on the ACTIONABLE bar — the shared `Bar`
    // shell renders without it while the outbox is still being read, and that pending state is the
    // first thing on screen. Reading the attribute immediately therefore returns null for a reason
    // that has nothing to do with the feature: the bar is visible before it is actionable.
    await expect
      .poll(async () => bar.getAttribute('data-visit-id'), { timeout: 15_000 })
      .not.toBeNull()
    const visitId = await bar.getAttribute('data-visit-id')

    const panel = page.getByRole('region', { name: /how many on this stop/i })
    const count = panel.locator('p[aria-live] span').first()
    const before = Number((await count.textContent()) ?? '0')

    // Two taps up, from whatever the day resolved to. Deliberately relative rather than "tap until it
    // reads 3": the seeded day's earlier stops set the starting count, and hardcoding the target
    // would make this spec fail whenever the seed's route changes for an unrelated reason.
    const more = panel.getByRole('button', { name: /one more person/i })
    await more.click()
    await more.click()
    const chosen = before + 2
    await expect(count).toHaveText(String(chosen))

    // A STOP MAY NEED STARTING FIRST. The seeded day is mid-route, so the current stop is either
    // in_progress (Complete is offered) or scheduled (Start is). Completing from scheduled is not a
    // legal transition, so Start has to happen first — and the arrival timestamp it writes is what
    // gives the completion a real span to multiply.
    const start = page.getByRole('button', { name: /^Start$/ })
    if (await start.isVisible().catch(() => false)) {
      await start.click()
      // The outbox flushes on its own; wait for the server status to come back as started rather
      // than for a fixed delay.
      await expect
        .poll(async () => (await readCosting(visitId!))?.status, { timeout: 20_000 })
        .toBe('in_progress')
      await page.reload()
    }

    // THE STEPPER'S VALUE MUST SURVIVE THE RELOAD, which is why it lives in the persisted draft
    // rather than in useState — same argument as the note presets (TURF-013). A crew who sets the
    // count at the address and reloads to clear a stuck map must not silently lose it.
    await expect(panel.locator('p[aria-live] span').first()).toHaveText(String(chosen))

    await page.getByRole('button', { name: /^Complete$/ }).click()
    await expect(page.getByText('Saved on this device')).toBeVisible({ timeout: 5_000 })

    // THE ASSERTION THE WHOLE SPEC IS FOR. Before the fix this poll would time out at 'in_progress':
    // the write left the device, reached the Server Action, and was rejected for a missing crew size.
    await expect
      .poll(async () => (await readCosting(visitId!))?.status, { timeout: 25_000 })
      .toBe('complete')

    const stored = await readCosting(visitId!)
    expect(stored?.crewSize).toBe(chosen)

    // LABOR HOURS ARE PER PERSON, AND THE ASSERTION IS AGAINST THE ROW'S OWN TIMESTAMPS.
    //
    // My first version capped this at "a few minutes × headcount" and it failed for a good reason
    // worth keeping: the seeded current stop is already in_progress with a 10:22am arrival, so an
    // evening test run legitimately produces an 8.9-hour span and 26.7 labor hours at a crew of 3.
    // The visit is not short — it has been open all day, which is exactly what the seed intends.
    //
    // So the invariant is derived from the same row rather than guessed: labor hours must equal the
    // stored span times the headcount, which is the definition in docs/domain-rules.md § 2 and the
    // thing this whole ticket exists to make true. That is stable at any hour, on any route.
    const laborHours = Number(stored?.laborHours ?? '0')
    expect(Number.isFinite(laborHours)).toBe(true)
    expect(laborHours).toBeGreaterThan(0)

    const spanHours =
      (new Date(stored!.departureAt!).getTime() - new Date(stored!.arrivalAt!).getTime()) / 3_600_000
    // Within a rounding step of the product. `numeric(6,2)` holds two decimals and the client rounds
    // once after multiplying, so 0.01 is the whole permissible gap.
    expect(Math.abs(laborHours - spanHours * chosen)).toBeLessThanOrEqual(0.01)

    // AND IT SATISFIES THE CONSTRAINT THAT WOULD HAVE REJECTED IT. Postgres already enforced this by
    // accepting the write, so this line is documentation of the ceiling rather than a second check —
    // but it names the constraint, so a future change that widens the client's arithmetic past what
    // the database allows fails here with the reason rather than as an opaque 500 in the field.
    expect(laborHours).toBeLessThanOrEqual((spanHours + 5 / 60) * chosen + 0.01)
  })

  test('the stepper is gone once the stop is closed out', async ({ page }) => {
    // It is an INPUT to a completion. Leaving it on screen after the fact invites a crew to change a
    // number that is already recorded and will not be re-sent — a control that appears to work and
    // does nothing, which is the inert-button failure TURF-013 spent a whole ticket removing.
    await page.goto('/today')

    const closed = page.getByText(/This stop is closed out|Saved on this device/)
    if (await closed.isVisible().catch(() => false)) {
      await expect(page.getByRole('region', { name: /how many on this stop/i })).toHaveCount(0)
    }
  })
})
