import postgres from 'postgres'
import { expect, test } from './fixtures'
import { usesSeededDay } from './seeded-day-lock'

import { businessLocalDate } from '../src/lib/datetime'

// THE OFFICE LANDING PAGE (TURF-023) — `/board`, where ROLE_HOME.office now points. Plus the
// scheduling entry points TURF-024 added to it.
//
// THE FIRST DESCRIBE IS STILL READ-ONLY, EVERY TEST, and that matters more now that the page HAS a
// write path: those assertions are the demo's guard rail, and they must pass without depending on
// anything the second describe does. The seeded rows they assert against (11 visits on the seeded
// day, Crew A mid-route, 86 Wrenfield Ct on a suspended account) are the same rows the owner
// presents from.
//
// THE SECOND DESCRIBE PERFORMS REAL WRITES, because a scheduling control tested against a stub
// proves nothing about the thing that actually broke last round — `createVisit` wrote `assigned_crew`
// without `crew_id` and every real insert was rejected by a check constraint while the mocked unit
// tests stayed green.
//
// AND IT NEVER TOUCHES A SEEDED ROW. It books its own visit ONTO TODAY'S DATE through the real form,
// so the visit it reschedules is one it created — the same discipline `visit-scheduling.spec.ts`
// uses, and a stronger guarantee than the `restore-visits.ts` snapshot fixture for this particular
// spec. Restore puts MUTATED COLUMNS back; a reschedule also CREATES a replacement row, which no
// column restore removes, so a snapshot-based version of this test would leave the demo at 72
// visits. Deleting the whole footprint by marker cannot leave one behind.
//
// The counts this file promises to leave exactly as it found them: 71 visits, 185 status events, 12
// stops on the seeded day, 1 of them in_progress.
//
// TWELVE, NOT ELEVEN — this comment said 11 and was wrong (TURF-046). There are 11 explicit
// `date: TODAY` rows in the seed PLUS one from the Hollen cadence, which is anchored to `TODAY` and
// therefore always lands on the seeded day. Nothing failed, because `demoCounts` compares before
// against after rather than against a literal, which is the right pattern and is why the error could
// sit here unnoticed. Corrected rather than deleted because a wrong number in a comment is the raw
// material someone later turns into an assertion.
//
// DESKTOP ONLY. The suite runs two authenticated projects: `office-desktop` holds the OFFICE
// session, and `field-mobile` holds the CREW one. A crew hitting /board is redirected by policy
// (route-policy.ts), which is correct behaviour and would look like a broken page here — so these
// run on the desktop project, which is also the form factor the office screen is designed for
// (docs/standards.md: office is desktop and data-dense).

test.describe('the office board (populated)', () => {
  // TAKES THE SEEDED-DAY LOCK because these assertions depend on today's route having a current stop.
  // Three specs now drive that stop to `complete` in other workers; a reader running mid-mutation sees
  // the empty state and fails on something that is behaving correctly. See e2e/seeded-day-lock.ts.
  usesSeededDay(test)

  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) < 1000,
    'the board is office-only and desktop-only; the mobile project carries the crew session',
  )

  test('renders the day across both crews, in per-crew route order', async ({ page }) => {
    await page.goto('/board')

    await expect(page.getByRole('heading', { level: 1, name: 'The board' })).toBeVisible()
    // Not the denied state — this project carries a real office session.
    await expect(page.getByText('You’re signed out')).toHaveCount(0)

    // Both seeded crews have a column. A board that grouped everything into one list would pass a
    // naive "renders stops" assertion while hiding the thing the screen exists to show.
    await expect(page.getByRole('heading', { name: 'Crew A' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Crew B' })).toBeVisible()

    // Stops that only exist in the seed, so this cannot pass against placeholder data. One from
    // each crew, because a bug in the grouping would drop a whole column.
    //
    // `.first()` ON KESTREL RIDGE, and the reason is domain rather than convenience: 1418 Kestrel Ridge Ln now
    // has TWO stops today — a mow and a grub-control treatment — because a property legitimately
    // receives more than one service on a day, and the materials capture needed a treatment on the
    // route to be reachable at all. So a strict locator resolves to two links and fails, which reads
    // like a duplicate-render bug and is not one.
    //
    // Asserting PRESENCE rather than uniqueness is the right assertion for this test anyway: it is
    // checking that the grouping did not drop a column, not that an address appears once.
    await expect(page.getByRole('link', { name: '1418 Kestrel Ridge Ln' }).first()).toBeVisible()
    await expect(page.getByRole('link', { name: '7700 Quarry Rd' })).toBeVisible()
  })

  test('shows money, which is the reason the office home moved off the crew screen', async ({
    page,
  }) => {
    await page.goto('/board')
    await expect(page.getByRole('heading', { level: 1, name: 'The board' })).toBeVisible()

    // THE POINT OF THE TICKET. /today strips money server-side by design (ADR-0013), so an office
    // user landing there could not read the numbers their own role exists for. The inverse of the
    // crew screen's `not.toMatch(/\$\s?\d/)` assertion, on the same regex.
    const visible = await page.locator('body').innerText()
    expect(visible).toMatch(/\$\s?\d/)

    // An AMOUNT is exactly two decimals — `formatMicros`, not `formatRate`. A "$29.5295" on this
    // page is the bug that shipped on a customer-shared screen earlier, so it is pinned: no
    // dollar figure anywhere on the board may carry more than two decimal places.
    const amounts = visible.match(/\$[\d,]+\.\d+/g) ?? []
    expect(amounts.length).toBeGreaterThan(0)
    for (const amount of amounts) {
      const fraction = amount.split('.')[1] ?? ''
      expect(fraction.length, `"${amount}" is not a two-decimal amount`).toBe(2)
    }
  })

  test('the suspended account appears as an office worklist item, not just a crew warning', async ({
    page,
  }) => {
    await page.goto('/board')

    // The office half of the field hold. The crew screen says only "do not work"; the board is
    // where the ACCOUNT problem belongs, because the office is the only party who can clear it.
    const held = page.getByRole('region', { name: /on hold/i })
    await expect(held).toBeVisible()
    await expect(held.getByRole('link', { name: '86 Wrenfield Ct' })).toBeVisible()
    await expect(held.getByText('Harlan Boyce')).toBeVisible()

    // NO AMOUNT OWED, anywhere in the hold block. There is no arrears figure in the database (it
    // is a Slice 6 roll-up), and a plausible-looking one on the screen an owner makes collection
    // calls from would be fabricated.
    expect(await held.innerText()).not.toMatch(/\$\s?\d/)
  })

  test('the unbilled queue reports work finished and not yet invoiced', async ({ page }) => {
    await page.goto('/board')

    const queue = page.getByRole('region', { name: /ready to invoice/i })
    await expect(queue).toBeVisible()
    // The seed has completed visits with no invoice_id, so the queue is non-empty and names its
    // oldest entry — the figure that says how far behind billing has fallen.
    await expect(queue.getByText(/completed visits?/)).toBeVisible()
    await expect(queue.getByText(/Oldest unbilled/)).toBeVisible()
  })

  test('every stop links into the property record rather than dead-ending', async ({ page }) => {
    // A board is an INDEX, not a replacement for the record: the office user gets the full detail
    // one click away, on the screen that already exists. A row with no way in would make the
    // board a poster.
    await page.goto('/board')

    const stopLink = page.getByRole('link', { name: '1418 Kestrel Ridge Ln' }).first()
    await stopLink.click()
    await page.waitForURL('**/properties/**')
    await expect(page.getByRole('heading', { level: 1, name: '1418 Kestrel Ridge Ln' })).toBeVisible()
  })

  test('is reachable from the office nav and leads it', async ({ page }) => {
    await page.goto('/properties')
    const nav = page.getByRole('navigation', { name: 'Main' })
    await nav.getByRole('link', { name: 'Board' }).click()
    await page.waitForURL('**/board')
    await expect(page.getByRole('heading', { level: 1, name: 'The board' })).toBeVisible()
  })

  test('the scheduling control is collapsed, so it does not compete with the hold signal', async ({
    page,
  }) => {
    await page.goto('/board')

    // THE DENSITY CONSTRAINT, asserted rather than asserted-in-a-comment. The board's first job is
    // the scan, and a control that shouted as loudly as the hold banner would bury the signal the
    // page exists to carry. So the trigger is present on actionable rows and its contents are NOT
    // rendered open: the reason selects that live inside it must be hidden until asked for.
    const triggers = page.getByText('Reschedule or cancel')

    // ONE CONTROL PER ACTIONABLE ROW, DERIVED FROM THE PAGE rather than hardcoded. Completed and
    // skipped stops are terminal and get no control at all, which is the same rule the property thread
    // follows — an affordance whose only outcome is an error message is not an affordance.
    //
    // This asserted a literal 6 and broke on a Monday. `TODAY` in the seed is clock-derived
    // (`businessLocalDate()`), so the shape of the day's route legitimately changes with the weekday —
    // on the day this was written 6 stops were actionable, and there are now 7. A literal here tests
    // the calendar, not the board: the invariant that matters is that every non-terminal row has
    // exactly one control and no terminal row has any.
    // THE LABELS THE BOARD ACTUALLY RENDERS, from STATUS_LABEL in day-board-crews.tsx: an
    // in_progress stop reads "On site", not "In progress". My first attempt at deriving this used the
    // status NAMES and silently under-counted by exactly the one in-progress row — a derived count is
    // only better than a literal if it derives the right thing.
    // SCOPED TO THE CREW COLUMNS' OWN <ol>, AND GATED ON A RETRYING ASSERTION. This is the third
    // attempt at this assertion, and the previous two each failed for a reason this one is
    // structurally immune to rather than merely lucky about.
    //
    // `getByRole('listitem')` was wrong for a reason that has nothing to do with the data. The board
    // sits behind a Suspense boundary (`board/loading.tsx`), so a production `next start` streams the
    // rows into a `<div hidden id="S:0">` and swaps them in on a rAF ~150ms after `load` fires.
    // Everything under `display:none` is absent from the ACCESSIBILITY TREE, so `role=listitem`
    // matched only the five NAV items until the swap landed — and `.count()` does not retry, so it
    // read 0 and the test failed in under half a second. `locator('ol > li')` is a CSS query and
    // matches through the hidden buffer, which is why the sibling test below never saw this.
    //
    // It was latent from the day the derived version was written and only became REACHABLE when the
    // suite moved to a production build (TURF-046): under `next dev` the compile was slow enough that
    // `goto` always returned after the reveal. Faster server, tighter window, real failure.
    //
    // A related trap worth naming, because it produced a 14-vs-7 count that looked like a duplicated
    // control: the raw HTML contains each trigger TWICE — once as real markup and once re-encoded in
    // the RSC flight payload inside `self.__next_f` script tags. Counting with grep sees 14; the DOM
    // has 7. Strip `<script>` before counting anything in a Next response by hand.
    const rows = page.locator('ol[aria-labelledby^="crew-"] > li')

    // THE GATE. A web-first assertion, so it retries until React reveals the boundary — and it also
    // means a zero-row board fails loudly here instead of vacuously satisfying the invariant below.
    await expect(rows.first()).toBeVisible()

    const actionable = rows.filter({ hasText: /Scheduled|On site/ })
    const terminal = rows.filter({ hasText: /Done|Skipped/ })
    const actionableCount = await actionable.count()
    const terminalCount = await terminal.count()

    // EVERY ROW IS ONE OR THE OTHER, which is the guard neither earlier attempt had. If STATUS_LABEL
    // (day-board-crews.tsx:42-47) gains a status or renames one, the sum stops matching and this fails
    // — instead of silently under-counting, which is exactly how attempt two missed the in-progress
    // row by matching status NAMES rather than the rendered labels.
    expect(actionableCount + terminalCount).toBe(await rows.count())
    expect(actionableCount).toBeGreaterThan(0)
    expect(terminalCount).toBeGreaterThan(0)

    // One control per actionable row, and none anywhere else. `triggers` is deliberately page-wide, so
    // a control leaking into the hold worklist or the unbilled queue fails here.
    await expect(triggers).toHaveCount(actionableCount)
    for (const row of await terminal.all()) {
      await expect(row.getByText('Reschedule or cancel')).toHaveCount(0)
    }

    // Closed. `toBeHidden` on the form inside, not on the summary, which is always visible.
    const anyReasonSelect = page.locator('select[name="reason"]').first()
    await expect(anyReasonSelect).toBeHidden()

    // And opening one reveals conduit's pair without a page navigation — the whole point is that the
    // owner does not leave the screen that told them the stop needed attention.
    await triggers.first().click()
    await expect(page.getByText('Move to another day').first()).toBeVisible()
    await expect(page.getByText('Cancel this visit').first()).toBeVisible()
    await expect(page).toHaveURL(/\/board$/)
  })

  test('a completed stop offers no scheduling control', async ({ page }) => {
    await page.goto('/board')

    // 1418 Kestrel Ridge Ln is seeded complete. Terminal means immutable (src/domain/visits/status.ts), so
    // its row must carry no control — scoped to the row, because sibling rows legitimately have one.
    //
    // SCOPED TO THE CREW COLUMN, not to any `li` on the page. This was an unscoped `locator('li')`
    // plus `.first()`, and it passed only by luck: a HELD stop appears in two containers (the crew
    // column and the hold worklist), so on a day where this address happened to be held, `.first()`
    // would pick the hold-worklist row — which legitimately carries no control — and the assertion
    // would prove nothing while staying green. Same class as the streamed-Suspense bug fixed above:
    // a locator that matches more surfaces than the claim is about.
    const completedRow = page
      .locator('ol[aria-labelledby^="crew-"] > li')
      .filter({ hasText: '1418 Kestrel Ridge Ln' })
      .first()
    await expect(completedRow).toContainText('Done')
    await expect(completedRow.getByText('Reschedule or cancel')).toHaveCount(0)
  })

  test('the held stop carries its control below the hold, not above it', async ({ page }) => {
    await page.goto('/board')

    // The suspended-account stop is still on today's route and still scheduled, so it is exactly the
    // stop an owner wants to cancel from here — the control and the "do not work" flag one line
    // apart. Asserted in the CREW COLUMN row, because that is the single place the control renders.
    const heldRow = page
      .locator('li')
      .filter({ hasText: '86 Wrenfield Ct' })
      .filter({ hasText: 'Account on hold' })
      .first()
    await expect(heldRow).toContainText('Account on hold')
    await expect(heldRow.getByText('Reschedule or cancel')).toBeVisible()

    // AND NOT IN THE WORKLIST AT THE TOP. Every field id inside conduit's component is derived from
    // the visit id, so rendering it for the same visit twice would put duplicate ids in the document
    // and point two `<label for>` at one target — a broken form for a screen-reader user, on the row
    // that must not be worked. The worklist stays a named list that links to the account.
    const held = page.getByRole('region', { name: /on hold/i })
    await expect(held.getByText('Reschedule or cancel')).toHaveCount(0)
  })
})

// ---------------------------------------------------------------------------
// The write path
// ---------------------------------------------------------------------------

/** Per-run marker, unique per worker process. `beforeAll` runs once PER WORKER and the suite is
 *  `fullyParallel`, so a marker shared with a concurrent run of this same file would have one run's
 *  cleanup delete the row another was mid-way through rescheduling (the failure
 *  `visit-scheduling.spec.ts` documents at length). */
//
// THE PREFIX IS NESTED INSIDE `visit-scheduling.spec.ts`'s, and that is not cosmetic — it is a real
// cross-spec defect this file found the hard way. That spec's `countRealVisits` counts "every visit
// whose crew_note does not start with E2E-TURF008", and asserts the number is unchanged across its
// own run. A sibling spec booking rows under ANY other marker is therefore counted as seeded data by
// it, and its demo-integrity assertion fails — which is what happened: my first marker was
// `E2E-TURF024` and their create test reported 72 where it expected 71, pointing at their own form.
//
// So this marker starts with theirs. Their filter excludes my rows and mine excludes theirs, and each
// spec's stale sweep is bounded to rows over an hour old so neither can reach the other's live data.
// The honest fix is a shared marker constant both specs import; that file is conduit's and is reported
// rather than edited.
const TEST_PREFIX = 'E2E-TURF008-B024'
const RUN_MARKER = `${TEST_PREFIX}-${process.pid}-${Date.now()}`

/**
 * THE CREW THIS SPEC BOOKS ONTO, AND IT MUST NOT BE CREW A.
 *
 * Found by controlled experiment rather than by reading, after the full suite failed intermittently in
 * a DIFFERENT spec on almost every run — equipment, offline-queue, smoke, visit-scheduling — while
 * every one of those files passed in isolation and this file passed in isolation. Skipping this
 * describe made three consecutive parallel runs green, which localised it here.
 *
 * The mechanism: the seeded crew user is `demo.crew@turfops.example`, `assigned_crew = 'Crew A'`, and
 * the `field-mobile` project holds that session. The crew screen shows CREW A's stops for TODAY. This
 * spec books its visits onto today by necessity — they have to appear on the board it drives — so
 * every stop it added under Crew A appeared mid-route on the crew screen that `screens.spec.ts` and
 * `offline-queue.spec.ts` are simultaneously asserting against, shifting "next stop" and the route
 * counts under them. Not data corruption; a live route those specs legitimately assume is stable.
 *
 * Booking onto Crew B keeps the whole footprint off the crew session's route while still landing on
 * the board, which groups by crew and renders both columns. The read-only assertions above still cover
 * Crew A, because they touch nothing.
 */
const BOARD_TEST_CREW = 'Crew B'

function connect() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set; the board write spec performs real writes.')
  return postgres(url, { max: 1, onnotice: () => {} })
}

/**
 * Deletes every visit this run created, and nothing else.
 *
 * A HARD delete, correct here and nowhere in the app: a real visit is never deleted because
 * job-costing history joins to it, but a test row has none — and a soft-deleted row would still count
 * in `select count(*) from visits`, which is the exact number this spec promises to restore.
 *
 * The replacement a reschedule creates carries no note of its own, so it is found through the marked
 * original's forward pointer. That pointer is a self-FK and must be cleared before its target is
 * deleted.
 */
async function deleteTestVisits(pattern: string, onlyStale = false): Promise<void> {
  const sql = connect()
  try {
    await sql.begin(async (tx) => {
      const staleClause = onlyStale ? tx`and created_at < now() - interval '1 hour'` : tx``
      const replacements = await tx`
        select rescheduled_to_visit_id as id from visits
        where crew_note like ${pattern} and rescheduled_to_visit_id is not null ${staleClause}
      `
      await tx`
        update visits set rescheduled_to_visit_id = null
        where crew_note like ${pattern} ${staleClause}
      `
      for (const row of replacements) {
        await tx`delete from visits where id = ${String(row.id)}`
      }
      // Anchored on a marker no operator note begins with, so it cannot reach a seeded row. Status
      // events cascade on `visit_status_events.visit_id`.
      await tx`delete from visits where crew_note like ${pattern} ${staleClause}`
    })
  } finally {
    await sql.end()
  }
}

/**
 * The demo's counts, all four in one round trip. Asserted before AND after, because "the tests pass"
 * is not the same claim as "the demo still exists".
 *
 * "MINE" IS NOT JUST THE MARKED ROWS, and getting that wrong is what made this helper report 72
 * visits against a demo it had not touched. A reschedule creates a REPLACEMENT visit, and the
 * replacement inherits nothing from the original's `crew_note` — by design, since a note about the
 * rained-out attempt does not describe the new one. So a filter keyed on the note alone counts the
 * replacement as seeded data.
 *
 * The replacement is identified the same way the cleanup finds it: through the marked original's
 * `rescheduled_to_visit_id`. That is the one link between them, which is exactly why the cleanup has
 * to clear the pointer before deleting its target.
 *
 * AND IT EXCLUDES EVERY SPEC'S ROWS, not only this run's — `E2E-%` rather than this file's marker.
 * That is not sloppiness about ownership; it is what makes the assertion mean what it says. The suite
 * is `fullyParallel`, so `visit-scheduling.spec.ts` is genuinely booking and cancelling its own visits
 * while this runs. Counting those as seeded data made this assertion fail against a demo nothing had
 * touched, and worse, it made it fail INTERMITTENTLY depending on worker timing — the kind of red that
 * gets rerun rather than read. The claim being made here is "the SEEDED rows are unchanged", and no
 * seeded row's note begins with E2E.
 */
async function demoCounts(date: string) {
  const sql = connect()
  try {
    const rows = await sql`
      with mine as (
        select id from visits where crew_note like 'E2E-%'
        union
        select rescheduled_to_visit_id from visits
          where crew_note like 'E2E-%' and rescheduled_to_visit_id is not null
      )
      select
        (select count(*)::int from visits
          where id not in (select id from mine)) as visits,
        (select count(*)::int from visit_status_events e
          where e.visit_id not in (select id from mine)) as events,
        (select count(*)::int from visits
          where scheduled_date = ${date} and id not in (select id from mine)) as stops_today,
        (select count(*)::int from visits
          where scheduled_date = ${date} and status = 'in_progress'
            and id not in (select id from mine)) as in_progress
    `
    return rows[0]
  } finally {
    await sql.end()
  }
}

/** A seeded property to book against. Read rather than hardcoded, so a seed change cannot silently
 *  point this spec at a property that no longer exists. */
async function firstProperty(): Promise<string> {
  const sql = connect()
  try {
    const rows = await sql`
      select id from properties
      where deleted_at is null and is_active = true
      order by address_line1 limit 1
    `
    const row = rows[0]
    if (row === undefined) throw new Error('No seeded property to book a stop against.')
    return String(row.id)
  } finally {
    await sql.end()
  }
}

async function readVisitByNote(note: string) {
  const sql = connect()
  try {
    const rows = await sql`
      select id, status, scheduled_date::text as scheduled_date, skip_reason, is_billable,
             cancel_reason, canceled_by_user_id, rescheduled_to_visit_id
      from visits where crew_note = ${note}
    `
    return rows[0] ?? null
  } finally {
    await sql.end()
  }
}

test.describe('scheduling from the board (TURF-024)', () => {
  // SERIAL within the worker, for the reason the marker comment gives: Playwright runs `beforeAll`
  // once per worker and `describe.configure({ mode: 'serial' })` orders tests inside one worker
  // without stopping a second worker entering the file — which the per-run marker handles.
  test.describe.configure({ mode: 'serial' })

  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) < 1000,
    'the board is office-only and desktop-only; the mobile project carries the crew session',
  )

  // The business-local day, through the ONE helper. Never `toISOString().slice(0,10)`: that is UTC,
  // so from 7pm Central this spec would book onto tomorrow and its own stop would not be on the board
  // it then asserts against.
  const today = businessLocalDate()

  // Before AND after: a crashed earlier run must not skew this one, and this run must not leave a row
  // for the next. The `before` sweep is bounded to rows older than an hour so it cannot reach a run
  // happening right now.
  //
  // GUARDED BY PROJECT (TURF-039). `test.skip` above is evaluated PER TEST and does NOT skip these
  // hooks, so without the guard the `field-mobile` project — which skips every test here — still fires
  // a delete CONCURRENTLY with this project's tests. Lower stakes than the other specs, because the
  // `after` sweep is bounded to this run's own marker, but the `before` sweep is prefix-wide and the
  // guard costs two lines.
  test.beforeAll(async ({}, testInfo) => {
    if (testInfo.project.name !== 'office-desktop') return
    await deleteTestVisits(`${TEST_PREFIX}%`, true)
  })
  test.afterAll(async ({}, testInfo) => {
    if (testInfo.project.name !== 'office-desktop') return
    await deleteTestVisits(`${RUN_MARKER}%`)
  })

  test('reschedules a stop without leaving the board, and the original keeps its own date', async ({
    page,
  }) => {
    const before = await demoCounts(today)
    const propertyId = await firstProperty()
    const note = `${RUN_MARKER} board-move`

    // BOOKED ONTO TODAY, through the real form, so it lands on the board this test then drives. Its
    // own row — never a seeded one.
    await page.goto(`/properties/${propertyId}/visits/new`)
    await page.getByLabel('Division').selectOption({ label: 'Lawncare' })
    await page.getByLabel('Scheduled date').fill(today)
    await page.getByLabel('Crew', { exact: true }).selectOption({ label: BOARD_TEST_CREW })
    await page.getByLabel('Note for the crew').fill(note)
    await page.getByRole('button', { name: 'Book this job' }).click()
    await expect(page.getByText(note)).toBeVisible()

    const created = await readVisitByNote(note)
    const visitId = String(created?.id)

    await page.goto('/board')

    // SCOPED BY VISIT ID throughout, never by row text. Every control inside conduit's component
    // carries the visit's id in its own id attribute, which is a stable handle across the revalidation
    // that follows a successful action. Getting this wrong is not a flaky test — it is a test that
    // POSTS TO THE WRONG VISIT, and an earlier spec skipped a seeded visit exactly that way.
    // TWO deliberate steps to reach the form, which is judgement call 2 asserted as behaviour: the
    // board's own collapsed trigger, then conduit's disclosure inside it.
    await page
      .locator(`li:has(#reschedule-date-${visitId}) summary`)
      .filter({ hasText: 'Reschedule or cancel' })
      .click()
    await page
      .locator(`li:has(#reschedule-date-${visitId}) summary`)
      .filter({ hasText: 'Move to another day' })
      .click()

    const form = page.locator(`form:has(#reschedule-date-${visitId})`)
    await page.locator(`#reschedule-date-${visitId}`).fill('2026-09-30')
    // RAIN — the single most common real scheduling action in this trade, and the reason this entry
    // point exists at all. Rain needs no billability answer: it is never billable and the domain layer
    // forces false regardless of what was submitted.
    await page.locator(`#reschedule-reason-${visitId}`).selectOption('rain')
    await form.getByRole('button', { name: 'Move to the new date' }).click()

    // THE OWNER IS STILL ON THE BOARD. That is the whole ticket: before this, acting on a stop meant
    // three navigations away from the screen that told them it needed attention.
    await expect(page).toHaveURL(/\/board$/)

    // POLLED, NOT READ ONCE, and the reason is a real defect this spec found rather than test
    // flakiness. On the property thread a successful action makes the form UNMOUNT — the visit becomes
    // terminal and `VisitScheduleActions` returns null — and that disappearance is what
    // `visit-scheduling.spec.ts` waits on before reading the database. On the BOARD it does not
    // happen, because `revalidateVisitSurfaces` (src/actions/visits.ts) revalidates
    // `/properties/[id]` and `/today` and NOT `/board`. So there is no DOM signal to wait for here,
    // and reading the row immediately read it before the write landed.
    //
    // Polling makes this test correct. It does NOT make the screen correct: the owner sees the stop
    // still sitting there as scheduled until they reload. Reported for relay — the fix is one line in
    // conduit's file, not a workaround in mine.
    await expect
      .poll(async () => (await readVisitByNote(note))?.status, { timeout: 10_000 })
      .toBe('skipped')

    // TAG THE REPLACEMENT WITH THIS RUN'S MARKER, immediately.
    //
    // Not for my own cleanup — that finds it through the forward pointer. It is for the SIBLING spec:
    // `visit-scheduling.spec.ts` asserts the seeded visit count is unchanged across its run, and its
    // filter is "every visit whose crew_note does not start with E2E-TURF008". A replacement row
    // inherits no note, so while it exists untagged that spec counts it as seeded data and its own
    // demo-integrity assertion fails against a demo neither spec has harmed. The suite is
    // `fullyParallel`, so the two files really do overlap in time.
    //
    // The honest fix is in their helper (count by identity, excluding replacements of marked rows —
    // the `with mine as (…)` shape `demoCounts` below uses). That file is conduit's, so it is reported
    // for relay and this narrows the window to a few milliseconds instead.
    const marked = await readVisitByNote(note)
    const sqlTag = connect()
    try {
      await sqlTag`
        update visits set crew_note = ${`${note} replacement`}
        where id = ${String(marked?.rescheduled_to_visit_id)}
      `
    } finally {
      await sqlTag.end()
    }

    const row = await readVisitByNote(note)
    // THE ORIGINAL KEEPS ITS OWN DATE and is skipped, not edited. Overwriting the date would erase the
    // fact that rain caused a delay and "how many mows did rain cost us in July" becomes unanswerable.
    expect(row?.scheduled_date).toBe(today)
    expect(row?.status).toBe('skipped')
    expect(row?.skip_reason).toBe('rain')
    expect(row?.is_billable).toBe(false)
    expect(row?.rescheduled_to_visit_id).not.toBeNull()

    // The replacement is a NEW visit on the new date, which is what keeps the rain-delay chain
    // traceable rather than collapsing it into a visit that was always on Sep 30.
    const sql = connect()
    try {
      const replacements = await sql`
        select status, scheduled_date::text as scheduled_date, crew_id, assigned_crew
        from visits where id = ${String(row?.rescheduled_to_visit_id)}
      `
      expect(replacements[0]?.status).toBe('scheduled')
      expect(replacements[0]?.scheduled_date).toBe('2026-09-30')
      // BOTH crew columns, consistently — the pair `visits_crew_id_and_label_together` binds. A
      // label-only write is the defect conduit found and it must not come back through this path.
      expect(replacements[0]?.assigned_crew).toBe(BOARD_TEST_CREW)
      expect(replacements[0]?.crew_id).not.toBeNull()
    } finally {
      await sql.end()
    }

    // The seeded demo is untouched — every one of the four counts.
    const after = await demoCounts(today)
    expect(after).toEqual(before)
  })

  test('cancelling from the board requires a reason and keeps the visit on the record', async ({
    page,
  }) => {
    const before = await demoCounts(today)
    const propertyId = await firstProperty()
    const note = `${RUN_MARKER} board-cancel`

    await page.goto(`/properties/${propertyId}/visits/new`)
    await page.getByLabel('Division').selectOption({ label: 'Lawncare' })
    await page.getByLabel('Scheduled date').fill(today)
    await page.getByLabel('Crew', { exact: true }).selectOption({ label: BOARD_TEST_CREW })
    await page.getByLabel('Note for the crew').fill(note)
    await page.getByRole('button', { name: 'Book this job' }).click()
    await expect(page.getByText(note)).toBeVisible()

    const created = await readVisitByNote(note)
    const visitId = String(created?.id)

    await page.goto('/board')
    await page
      .locator(`li:has(#cancel-reason-${visitId}) summary`)
      .filter({ hasText: 'Reschedule or cancel' })
      .click()
    await page
      .locator(`li:has(#cancel-reason-${visitId}) summary`)
      .filter({ hasText: 'Cancel this visit' })
      .click()

    const reason = page.locator(`#cancel-reason-${visitId}`)
    // NO DEFAULT REASON, and on the board this is doing more work than it does on the property thread:
    // this screen is denser and a mis-click likelier, so the select that starts on no valid value is
    // the accident guard. A mis-tap that reaches the button submits an empty value and is rejected —
    // which is a better guard than a confirm() dialog because it also produces the report the owner
    // runs ("how many did we cancel because we booked them wrong").
    await expect(reason).toHaveValue('')
    await reason.selectOption('crew_unavailable')

    const form = page.locator(`form:has(#cancel-reason-${visitId})`)
    await form.getByRole('button', { name: 'Cancel this visit' }).click()

    // THE ROW DOES NOT DISAPPEAR, and it should. Canceled is terminal and `getRouteForDate` excludes
    // canceled visits, so a revalidated board would drop this stop off the day entirely — which is the
    // confirmation an owner needs. It does not happen because `revalidateVisitSurfaces` does not
    // revalidate `/board` (see the note in the reschedule test above). So this waits on the DATABASE
    // rather than on a DOM signal that the missing revalidation never sends.
    //
    // Deliberately NOT asserting `expect(form).toHaveCount(0)`: that assertion would be the correct one
    // and it would fail today. Pinning the broken behaviour would be worse than not testing it, so the
    // gap is reported for relay instead, and this test asserts only what it can honestly claim.
    await expect
      .poll(async () => (await readVisitByNote(note))?.status, { timeout: 10_000 })
      .toBe('canceled')

    const row = await readVisitByNote(note)
    // CANCELED, NOT DELETED, with a reason and an actor from the SESSION. The row is the evidence it
    // was ever booked.
    expect(row?.status).toBe('canceled')
    expect(row?.cancel_reason).toBe('crew_unavailable')
    expect(row?.canceled_by_user_id).not.toBeNull()

    expect(await demoCounts(today)).toEqual(before)
  })

  test('refuses to guess billability when the reason is one that genuinely depends', async ({
    page,
  }) => {
    const propertyId = await firstProperty()
    const note = `${RUN_MARKER} board-billability`

    await page.goto(`/properties/${propertyId}/visits/new`)
    await page.getByLabel('Division').selectOption({ label: 'Lawncare' })
    await page.getByLabel('Scheduled date').fill(today)
    await page.getByLabel('Crew', { exact: true }).selectOption({ label: BOARD_TEST_CREW })
    await page.getByLabel('Note for the crew').fill(note)
    await page.getByRole('button', { name: 'Book this job' }).click()
    await expect(page.getByText(note)).toBeVisible()

    const created = await readVisitByNote(note)
    const visitId = String(created?.id)

    await page.goto('/board')
    await page
      .locator(`li:has(#reschedule-date-${visitId}) summary`)
      .filter({ hasText: 'Reschedule or cancel' })
      .click()
    await page
      .locator(`li:has(#reschedule-date-${visitId}) summary`)
      .filter({ hasText: 'Move to another day' })
      .click()

    const form = page.locator(`form:has(#reschedule-date-${visitId})`)
    await page.locator(`#reschedule-date-${visitId}`).fill('2026-10-01')
    // A locked gate is billable if it was the customer's error and not if it was ours, so the domain
    // layer REFUSES to default it. THE BOARD MUST NOT BE THE SCREEN WHERE THAT RULE IS SOFTER: it is
    // the same component and the same action, and this test is the guard against a future "quick"
    // board-specific path that defaults the answer to make a rain day faster.
    await page.locator(`#reschedule-reason-${visitId}`).selectOption('gate_locked_no_access')
    await form.getByRole('button', { name: 'Move to the new date' }).click()

    // REJECTED, with the question asked rather than an assumption made — and the error lands ON THE
    // BOARD, inside the row's own form, which is the reason the controls are inline rather than behind
    // a link that would have navigated away from where the error had to appear.
    await expect(form.getByText(/Billability depends on the circumstances/i)).toBeVisible()

    // And the form still holds what was typed. This rejection is GUARANTEED for two of the six
    // reasons, so losing the date here would make the reasons needing the most care the most tedious
    // to record.
    await expect(page.locator(`#reschedule-date-${visitId}`)).toHaveValue('2026-10-01')
    await expect(page.locator(`#reschedule-reason-${visitId}`)).toHaveValue('gate_locked_no_access')

    // Nothing moved.
    const row = await readVisitByNote(note)
    expect(row?.status).toBe('scheduled')
    expect(row?.rescheduled_to_visit_id).toBeNull()
  })
})
