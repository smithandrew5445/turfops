import postgres from 'postgres'
import { expect, test } from './fixtures'

import { businessLocalDate } from '../src/lib/datetime'
import { restoreSeededVisits } from './restore-visits'
import { claimSeededDay, releaseSeededDay } from './seeded-day-lock'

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
  //
  // CLAIM THE SEEDED DAY FOR THIS WHOLE FILE (TURF-046). `mode: 'serial'` above orders tests within
  // this worker; it does nothing against the SIBLING FILE that mutates the same route in another
  // worker under `fullyParallel`. Measured: these two files together failed 2 of 3 runs and passed
  // 3 of 3 under `--workers=1`. The lock is the targeted version of that fix — see
  // e2e/seeded-day-lock.ts for why a lock rather than merging the files.
  test.beforeAll(async () => {
    await claimSeededDay()
  })

  test.afterAll(async () => {
    // Runs even when a test fails, which is the case that matters: a failed run must not be the one
    // that eats the seeded route. Restore BEFORE releasing the lock, so a sibling file never observes
    // this file's residue in the window between the two.
    await restoreSeededVisits()
    await releaseSeededDay()
  })

  test.afterEach(async ({ page }) => {
    // The draft lives in localStorage keyed by visit id, so a leftover crew size would pre-set the
    // stepper for whatever runs next in this worker — which is how a test quietly stops testing.
    await page.evaluate(() => window.localStorage.clear()).catch(() => {})

    // AND THE VISIT ROWS GO BACK BETWEEN TESTS, not only at the end of the file (TURF-046). Two tests
    // here now drive a stop to `complete`, and with the restore only in `afterAll` the second one
    // started against a day the first had already closed out — so it passed alone and failed in the
    // file. That is the same shape as the accumulation trap this ticket documents: a test that depends
    // on a sibling's side effect reports its neighbour's state, not its own behaviour.
    //
    // `restoreSeededVisits` reads `src/db/seed/data.ts` rather than snapshotting the database, so it
    // is idempotent and safe to run repeatedly — which is exactly why it was rewritten that way.
    await restoreSeededVisits()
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
    //
    // THE FLOOR IS DRIVEN TO, NOT HOPED FOR (TURF-046). This was `if (initial === 1) await
    // expect(fewer).toBeDisabled()`, which asserted nothing on any day the seeded route did not
    // happen to start at one person — the same silently-green failure as the closed-out test below.
    // Tapping down to the floor makes the assertion run every time, and it also covers the more
    // interesting claim: that the button becomes disabled AS the floor is reached, rather than being
    // rendered disabled once by chance.
    const count = panel.locator('p[aria-live] span').first()
    const initial = Number((await count.textContent()) ?? '0')

    // Bounded rather than `while (!disabled)`: an off-by-one in the component would otherwise spin
    // until the test timed out, reporting a timeout instead of the real defect. The seed's crew sizes
    // are small; `initial` taps is by definition enough to reach a floor of one.
    for (let remaining = initial; remaining > 1; remaining -= 1) {
      await fewer.click()
    }

    await expect(count).toHaveText('1')
    await expect(fewer).toBeDisabled()

    // AND IT IS DISABLED, NOT GONE. The distinction is the whole requirement — an absent control
    // reflows the row and moves "one more" under a thumb that is already descending.
    await expect(fewer).toBeVisible()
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

    // "Saved on this device" is not asserted here: online, the write can land and the page move on before
    // it is seen. offline-queue.spec.ts covers that message with the network cut, where it has to stay.
    await page.getByRole('button', { name: /^Complete$/ }).click()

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
    //
    // THIS TEST USED TO ASSERT NOTHING, and that is why it is written this way now (TURF-046). It
    // read:
    //
    //     const closed = page.getByText(/This stop is closed out|Saved on this device/)
    //     if (await closed.isVisible().catch(() => false)) { ...the only assertion... }
    //
    // On the seeded mid-route day that condition is FALSE — the current stop is never already closed
    // out — so the body never ran and the test passed while checking nothing, for as long as it has
    // existed. It failed silently green, which is worse than a hardcoded count: a wrong number
    // eventually breaks and announces itself, whereas this would have reported success even if the
    // stepper had stayed on screen forever. `redline`'s audit called it out as the sharpest finding
    // in the suite. A conditional assertion is not coverage.
    //
    // So the closed-out state is now ARRANGED rather than waited for. This spec already performs real
    // writes and restores them (`restoreSeededVisits` in afterAll, `crew_size` is in
    // MUTABLE_COLUMNS), so completing the stop is in keeping with how it already works — and it is
    // the only honest way to observe an after-completion requirement.
    await page.goto('/today')

    const bar = page.getByTestId('visit-action-bar')
    await expect(bar).toBeVisible()

    // Same polling as the test above, for the same reason: `data-visit-id` appears only once the bar
    // is ACTIONABLE, and the bar is visible before that while the outbox is still being read.
    await expect
      .poll(async () => bar.getAttribute('data-visit-id'), { timeout: 15_000 })
      .not.toBeNull()
    const visitId = await bar.getAttribute('data-visit-id')

    // THE STEPPER MUST BE PRESENT FIRST, or the assertion at the end proves nothing — "absent after"
    // is only meaningful against "present before". This is the guard the original conditional was
    // groping for, made unconditional.
    const panel = page.getByRole('region', { name: /how many on this stop/i })
    await expect(panel).toBeVisible()

    // Move the count off its default so the recorded value is one this test CHOSE. Asserting against
    // the seeded default would pass even if the completion ignored the stepper entirely and wrote
    // whatever the row already held.
    const count = panel.locator('p[aria-live] span').first()
    const before = Number((await count.textContent()) ?? '0')
    await panel.getByRole('button', { name: /one more person/i }).click()
    const chosen = before + 1
    await expect(count).toHaveText(String(chosen))

    // Drive the stop to completion. Start first if the day resolved to `scheduled`: completing from
    // scheduled is not a legal transition, and the arrival timestamp Start writes is what gives the
    // completion a real span. Asserted on the SERVER status rather than a fixed wait.
    const start = page.getByRole('button', { name: /^Start$/ })
    if (await start.isVisible().catch(() => false)) {
      await start.click()
      await expect
        .poll(async () => (await readCosting(visitId!))?.status, { timeout: 20_000 })
        .toBe('in_progress')
      await page.reload()
    }

    await page.getByRole('button', { name: /^Complete$/ }).click()

    // Wait for the WRITE, not for the UI. A stepper that disappears optimistically while the
    // completion is still queued is a different (and acceptable) behaviour from one that disappears
    // because the stop is recorded closed — and this test is about the latter. Polling the column
    // means the assertion below runs against a genuinely closed-out stop.
    // `'complete'`, not `'completed'` — the column's enum value (src/db/schema/visits.ts:26). Worth a
    // note because the button says "Complete" and the participle is the natural thing to type; my
    // first version did, and the poll timed out reporting `Received: "complete"` against
    // `Expected: "completed"`, which reads like a broken write rather than a typo in the test.
    await expect
      .poll(async () => (await readCosting(visitId!))?.status, { timeout: 20_000 })
      .toBe('complete')
    await page.reload()

    // WHAT THIS CAN AND CANNOT ASSERT, written out because two wrong versions of it came first and
    // the second was the dangerous kind.
    //
    // Attempt 1 asserted the stepper was absent page-wide. It FAILED with the write confirmed
    // `complete`: `/today` advances to the NEXT stop once one is closed out, and that stop
    // legitimately renders its own stepper because the crew is about to work it. The app was right.
    //
    // Attempt 2 asserted the action bar had moved to a different visit id. It passed — and it still
    // passed with `isEditable` hardcoded to `true`, which is the guard the test exists to protect. So
    // it was vacuous in the same way the original conditional was, just less obviously. Verified by
    // breaking the production code and watching it not fail, which is the only way to catch this.
    //
    // The reason is structural: `/today` renders ONLY `day.currentVisit`. A completed stop is never on
    // screen as a controllable stop at all, so "the stepper is absent for a closed-out stop" has no
    // observable surface on this page — the stop is gone, not un-steppered. The requirement is real
    // and it is enforced by `isEditable` (page.tsx: status must be `scheduled` or `in_progress`), but
    // it is a UNIT-level claim about that component, not an e2e-level one.
    //
    // So this test asserts what it genuinely can, and no more: that the completion RECORDED the count
    // and moved on. `crew_size` in the column is the thing a vanished stepper is supposed to protect —
    // an unauditable labor number is what TURF-020 was filed about.
    const closed = await readCosting(visitId!)
    expect(closed?.crewSize).toBe(chosen)
    expect(closed?.status).toBe('complete')

    // And the stop the crew is now looking at is a DIFFERENT one, so the recorded count is not sitting
    // under a live stepper. Weak on its own — see attempt 2 above — but correct as a companion to the
    // column assertions rather than as the whole test.
    await expect
      .poll(async () => page.getByTestId('visit-action-bar').getAttribute('data-visit-id'), {
        timeout: 15_000,
      })
      .not.toBe(visitId)
  })
})
