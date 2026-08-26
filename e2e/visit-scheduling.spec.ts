import postgres from 'postgres'
import { expect, test } from './fixtures'

import { crewRows, divisionRows } from '../src/db/seed/accounts'
import { countSeededVisits } from './demo-counts'

// END-TO-END FOR OFFICE SCHEDULING (TURF-008): book a one-off job through the real form, then cancel
// and reschedule real visits.
//
// THIS SPEC PERFORMS REAL WRITES, and it must. `createVisit`, `cancelVisit` and `rescheduleVisit`
// were written, validated and unit-tested since Slice 1 with ZERO callers, and their unit tests run
// against a mocked Drizzle client that has no constraints. That is precisely why they hid a defect
// that a single real insert exposes: `createVisit` wrote `assigned_crew` without `crew_id`, which
// migration 0003's `visits_crew_id_and_label_together` check rejects outright. Every create would
// have failed in production while the suite stayed green. A stubbed e2e would have missed it too.
//
// AND IT MUST LEAVE THE SEEDED 71 VISITS EXACTLY AS THEY WERE. The seeded day is the demo the owner
// presents from, and an earlier agent's e2e walked a whole crew route and destroyed it — which is why
// `restore-visits.ts` exists. CREATING a visit is the riskier direction: a leftover row changes the
// demo's counts and shows up on both the board and the property thread.
//
// THE CLEANUP STRATEGY, and why it is not the snapshot fixture:
//
//   * Every visit this spec creates carries a distinguishable marker in its `crew_note`, and the
//     cleanup deletes BY THAT MARKER ONLY. It cannot reach a seeded row even if the assertions fail
//     halfway through. `visit_status_events.visit_id` is `on delete cascade`, so the creation events
//     go with them.
//   * The cancel and reschedule tests operate on visits this spec CREATED, never on a seeded one. So
//     there is no seeded state to snapshot: the whole footprint is deletable by marker. That is a
//     stronger guarantee than restore, which has to put mutated columns back correctly.
//   * A reschedule creates a REPLACEMENT visit. The replacement inherits nothing from the original's
//     note, so the cleanup deletes the marked original's forward pointer first and then both rows —
//     see `deleteTestVisits`.
//
// Deliberately raw `postgres` rather than the Drizzle client in src/db, matching restore-visits.ts:
// that module is `server-only` and carries the hot-reload pool singleton, neither of which belongs in
// a Playwright worker.

/** The shared prefix, long and obviously synthetic so it cannot collide with a note an operator would
 *  type into the crew-note box. Used ONLY by the stale sweep. */
const TEST_PREFIX = 'E2E-TURF008'

/**
 * THE MARKER THIS RUN OWNS, and it is per-run rather than shared for a reason that cost me a debugging
 * pass.
 *
 * Playwright runs `beforeAll` ONCE PER WORKER, and the suite is `fullyParallel`. A cleanup keyed on the
 * shared prefix therefore deletes rows belonging to a CONCURRENT instance of this same describe — which
 * is what happened: the create test's row vanished mid-test because another worker's `beforeAll` wiped
 * it, and the failure read as "the form did not save" when the form was fine. `describe.configure
 * ({ mode: 'serial' })` orders tests within one worker; it does not stop a second worker entering the
 * file.
 *
 * So each run owns a unique marker, and its cleanup deletes only its own rows. Nothing this spec does
 * can reach another run's data, let alone a seeded row.
 */
const RUN_MARKER = `${TEST_PREFIX}-${process.pid}-${Date.now()}`

function testNote(label: string): string {
  return `${RUN_MARKER} ${label}`
}

function connect() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set; the scheduling spec performs real writes.')
  return postgres(url, { max: 1, onnotice: () => {} })
}

/**
 * Deletes every visit this spec could have created, and nothing else.
 *
 * A hard DELETE rather than the soft delete the app uses. That is correct HERE and nowhere in the
 * app: a real visit is never deleted because job-costing history joins to it, but a test row has no
 * history, and leaving it soft-deleted would still count in `select count(*) from visits` — which is
 * the exact number this spec promises to restore.
 */
async function deleteTestVisits(): Promise<void> {
  await deleteByPattern(`${RUN_MARKER}%`)
}

/**
 * Rows left by a CRASHED earlier run, swept once at the start.
 *
 * Keyed on the shared prefix but bounded to rows older than an hour, so it cannot reach a run happening
 * right now — the failure mode the per-run marker exists to prevent. Without this, a crashed run's rows
 * would accumulate in the owner's demo forever, since no later run owns their marker.
 */
async function sweepStaleTestVisits(): Promise<void> {
  await deleteByPattern(`${TEST_PREFIX}%`, true)
}

async function deleteByPattern(pattern: string, onlyStale = false): Promise<void> {
  const sql = connect()
  try {
    await sql.begin(async (tx) => {
      const staleClause = onlyStale ? tx`and created_at < now() - interval '1 hour'` : tx``
      // The replacement rows created by a reschedule. Found through the marked original's forward
      // pointer, because the replacement carries no note of its own.
      const replacements = await tx`
        select rescheduled_to_visit_id as id from visits
        where crew_note like ${pattern} and rescheduled_to_visit_id is not null ${staleClause}
      `
      // Clear the pointer before deleting its target: `rescheduled_to_visit_id` is a self-FK and
      // deleting the replacement first would violate it.
      await tx`
        update visits set rescheduled_to_visit_id = null
        where crew_note like ${pattern} ${staleClause}
      `
      for (const row of replacements) {
        await tx`delete from visits where id = ${String(row.id)}`
      }
      // The `like` is anchored at the start on a marker no operator note begins with, so a seeded row
      // cannot match. Status events cascade.
      await tx`delete from visits where crew_note like ${pattern} ${staleClause}`
    })
  } finally {
    await sql.end()
  }
}

/**
 * The seeded visits, so the spec can assert it left them alone.
 *
 * DELEGATES TO THE SHARED HELPER (TURF-046). This had its own copy of the query, keyed on
 * `crew_note is null or crew_note not like <marker>`, and that null check counted `board.spec.ts`'s
 * reschedule REPLACEMENT rows as seeded data — because a replacement inherits no crew note. Board
 * already had the correct query and documented the trap; the fix was never back-ported here, so this
 * spec failed intermittently depending on which worker committed first. One definition now, in
 * `e2e/demo-counts.ts`, which is where the full argument lives.
 */
async function countRealVisits(): Promise<number> {
  return countSeededVisits()
}

/** A seeded property to book against, plus its address for the assertions. Read rather than
 *  hardcoded: a seed change must not silently point this spec at a property that no longer exists. */
async function firstProperty(): Promise<{ id: string; addressLine1: string }> {
  const sql = connect()
  try {
    const rows = await sql`
      select id, address_line1 from properties
      where deleted_at is null and is_active = true
      order by address_line1 limit 1
    `
    const row = rows[0]
    if (row === undefined) throw new Error('No seeded property to book a job against.')
    return { id: String(row.id), addressLine1: String(row.address_line1) }
  } finally {
    await sql.end()
  }
}

/** The crew and date a created visit actually landed with — the pair the FK binds together. */
async function readVisitByNote(note: string) {
  const sql = connect()
  try {
    const rows = await sql`
      select id, status, scheduled_date::text as scheduled_date, crew_id, assigned_crew,
             revenue_micros, service_type, skip_reason, is_billable, rescheduled_to_visit_id
      from visits where crew_note = ${note}
    `
    return rows[0] ?? null
  } finally {
    await sql.end()
  }
}


/** A property that actually HAS completed visits, for the terminal-state assertion. Discovered rather
 *  than hardcoded: `firstProperty` is alphabetical and its thread may legitimately be all-scheduled,
 *  which made the assertion vacuous rather than failing honestly. */
async function propertyWithCompletedVisits(): Promise<string> {
  const sql = connect()
  try {
    const rows = await sql`
      select v.property_id as id, count(*)::int as n
      from visits v
      join properties p on p.id = v.property_id
      where v.status = 'complete' and v.deleted_at is null and p.deleted_at is null
      group by v.property_id
      order by n desc
      limit 1
    `
    const row = rows[0]
    if (row === undefined) throw new Error('No property with a completed visit to assert against.')
    return String(row.id)
  } finally {
    await sql.end()
  }
}

test.describe('office visit scheduling', () => {
  // SERIAL, for the same reason as the equipment spec: the suite is `fullyParallel` and Playwright
  // runs `beforeAll` once per worker, so a parallel worker's cleanup would delete the row another
  // worker was part-way through cancelling.
  test.describe.configure({ mode: 'serial' })

  test.skip(({ viewport }) => (viewport?.width ?? 0) < 1000, 'the property record is desktop-only')

  // Before AND after: a crashed previous run must not leave a row that skews this one, and this run
  // must not leave one for the next.
  //
  // GUARDED BY PROJECT (TURF-039). `test.skip` above is evaluated PER TEST and does NOT skip these
  // hooks, so without the guard the `field-mobile` project — which skips every test here — still fires
  // a prefix-wide delete CONCURRENTLY with this project's tests, removing rows they are mid-way through
  // asserting on. `mode: 'serial'` orders tests within a project; these are two projects.
  test.beforeAll(async ({}, testInfo) => {
    if (testInfo.project.name !== 'office-desktop') return
    await sweepStaleTestVisits()
  })
  test.afterAll(async ({}, testInfo) => {
    if (testInfo.project.name !== 'office-desktop') return
    await deleteTestVisits()
  })

  test('books a one-off job through the form and sees it in the activity thread', async ({
    page,
  }) => {
    const before = await countRealVisits()
    const property = await firstProperty()
    const note = testNote('booked')

    await page.goto(`/properties/${property.id}`)

    // THE AFFORDANCE THAT WENT NOWHERE UNTIL THIS TICKET. "Add job", the trade's word for a one-off.
    await page.getByRole('link', { name: 'Add job' }).click()
    await expect(page).toHaveURL(new RegExp(`/properties/${property.id}/visits/new$`))

    // THE CREW DROPDOWN HAS A REAL SOURCE — the `crews` table, active rows in `sort_order`. Not a
    // hardcoded list and not `select distinct assigned_crew`. The option VALUE is a uuid, which is
    // what makes the (crew_id, assigned_crew) pair impossible to mismatch.
    // `exact`, because getByLabel('Crew') also substring-matches "Note for the crew".
    const crew = page.getByLabel('Crew', { exact: true })
    // DERIVED from the seed's `crewRows` rather than the literal 2 (TURF-046). Adding a crew should
    // update this test, not break it — and if the dropdown ever stops reflecting the table, that IS
    // the defect worth failing on.
    await expect(crew.locator('option')).toHaveCount(crewRows.length)
    await expect(crew.locator('option').first()).toHaveText('Crew A')
    const crewValue = await crew.locator('option').first().getAttribute('value')
    expect(crewValue).toMatch(/^[0-9a-f-]{36}$/)

    // The division dropdown comes from the `divisions` table (TURF-008 acceptance criteria).
    // Likewise derived from `divisionRows` (TURF-046).
    await expect(page.getByLabel('Division').locator('option')).toHaveCount(divisionRows.length)

    await page.getByLabel('Division').selectOption({ label: 'Lawncare' })
    await page.getByLabel('Service').selectOption('mowing')
    await page.getByLabel('Scheduled date').fill('2026-09-15')
    await crew.selectOption({ label: 'Crew A' })
    await page.getByLabel('Revenue').fill('65.00')
    await page.getByLabel('Note for the crew').fill(note)

    await page.getByRole('button', { name: 'Book this job' }).click()

    // A success REDIRECTS to the property record, where the new visit is in the thread.
    await expect(page).toHaveURL(new RegExp(`/properties/${property.id}$`));
    await expect(page.getByText(note)).toBeVisible()

    // THE ROW AS POSTGRES ACTUALLY STORED IT. This is the assertion the mocked unit tests could not
    // make, and the one that proves the crew_id defect is fixed: both columns set, consistently.
    const row = await readVisitByNote(note)
    expect(row).not.toBeNull()
    expect(row?.status).toBe('scheduled')
    expect(row?.crew_id).toBe(crewValue)
    expect(row?.assigned_crew).toBe('Crew A')
    // Money as bigint microdollars: $65.00 is 65_000_000, never 65 or 6500 (ADR-0005).
    expect(String(row?.revenue_micros)).toBe('65000000')

    // THE SEEDED VISITS ARE UNTOUCHED — the assertion that keeps the demo alive.
    expect(await countRealVisits()).toBe(before)
  })

  test('books a job with no price, because a one-off is often booked before it is quoted', async ({
    page,
  }) => {
    const property = await firstProperty()
    const note = testNote('unpriced')

    await page.goto(`/properties/${property.id}/visits/new`)
    await page.getByLabel('Division').selectOption({ label: 'Lawncare' })
    await page.getByLabel('Scheduled date').fill('2026-09-16')
    await page.getByLabel('Crew', { exact: true }).selectOption({ label: 'Crew B' })
    // Revenue deliberately left blank. Blank means "not priced yet", which is a different fact from
    // $0.00 — and nothing may nag about it or refuse the save.
    await page.getByLabel('Note for the crew').fill(note)
    await page.getByRole('button', { name: 'Book this job' }).click()

    await expect(page).toHaveURL(new RegExp(`/properties/${property.id}$`))

    const row = await readVisitByNote(note)
    expect(row?.status).toBe('scheduled')
    // NULL, not zero. Storing 0 would claim the job is free.
    expect(row?.revenue_micros).toBeNull()
    expect(row?.assigned_crew).toBe('Crew B')
  })

  test('cancelling requires a reason chosen from the enum, and keeps the visit on the record', async ({
    page,
  }) => {
    const property = await firstProperty()
    const note = testNote('to-cancel')

    // Book the visit this test will cancel, so it never touches a seeded row.
    await page.goto(`/properties/${property.id}/visits/new`)
    await page.getByLabel('Division').selectOption({ label: 'Lawncare' })
    await page.getByLabel('Scheduled date').fill('2026-09-17')
    await page.getByLabel('Crew', { exact: true }).selectOption({ label: 'Crew A' })
    await page.getByLabel('Note for the crew').fill(note)
    await page.getByRole('button', { name: 'Book this job' }).click()
    await expect(page.getByText(note)).toBeVisible()

    const created = await readVisitByNote(note)
    const visitId = String(created?.id)

    // THE CONTROL IS BEHIND A DISCLOSURE, so cancelling is never one tap from the thread. Targeted
    // by its <summary>: the disclosure trigger and the submit button inside it deliberately carry the
    // SAME words, because "Cancel this visit" is what both steps do and renaming one to disambiguate a
    // test would make the UI worse.
    //
    // Scoped by VISIT ID rather than by the note text, so the click cannot land on a seeded row — see
    // the note in the billability test.
    await page
      .locator(`li:has(#cancel-reason-${visitId}) summary`)
      .filter({ hasText: 'Cancel this visit' })
      .click()
    const form = page.locator(`form:has(#cancel-reason-${visitId})`)

    const reason = page.locator(`#cancel-reason-${visitId}`)
    // NO DEFAULT REASON. This is the accident guard: a mis-tap that reaches the button submits an
    // empty value and is rejected, and the enum requirement doubles as the report the owner runs.
    await expect(reason).toHaveValue('')
    await reason.selectOption('scheduling_error')

    await form.getByRole('button', { name: 'Cancel this visit' }).click()

    // THE CONFIRMATION IS THE ROW ITSELF. `cancelVisit` revalidates the property page, so the thread
    // re-renders with this visit `canceled` — and because canceled is terminal, the disclosures
    // disappear with it. That is the success signal; there is deliberately no success sentence (see
    // the note in visit-schedule-actions.tsx).
    const canceledRow = page.locator('li').filter({ hasText: note }).first()
    await expect(canceledRow).toContainText('canceled')
    await expect(canceledRow.locator('summary')).toHaveCount(0)

    // CANCELED, NOT DELETED, with a reason and an actor. A crew must never be able to make a visit
    // disappear, and neither does the office — the row is the evidence that it was booked.
    const sql = connect()
    try {
      const rows = await sql`
        select status, cancel_reason, canceled_by_user_id, canceled_at
        from visits where id = ${visitId}
      `
      expect(rows[0]?.status).toBe('canceled')
      expect(rows[0]?.cancel_reason).toBe('scheduling_error')
      // From the SESSION, never the form. A client-supplied actor would let anyone forge the trail.
      expect(rows[0]?.canceled_by_user_id).not.toBeNull()
      expect(rows[0]?.canceled_at).not.toBeNull()
    } finally {
      await sql.end()
    }
  })

  test('rescheduling skips the original and creates a replacement pointing back at it', async ({
    page,
  }) => {
    const property = await firstProperty()
    const note = testNote('to-move')

    await page.goto(`/properties/${property.id}/visits/new`)
    await page.getByLabel('Division').selectOption({ label: 'Lawncare' })
    await page.getByLabel('Scheduled date').fill('2026-09-18')
    await page.getByLabel('Crew', { exact: true }).selectOption({ label: 'Crew A' })
    await page.getByLabel('Note for the crew').fill(note)
    await page.getByRole('button', { name: 'Book this job' }).click()
    await expect(page.getByText(note)).toBeVisible()

    const created = await readVisitByNote(note)
    const visitId = String(created?.id)

    await page
      .locator(`li:has(#reschedule-date-${visitId}) summary`)
      .filter({ hasText: 'Move to another day' })
      .click()
    const form = page.locator(`form:has(#reschedule-date-${visitId})`)

    // THE UI SAYS WHAT THIS ACTUALLY DOES, rather than reading like an edit. A reschedule does not
    // move the original — it skips it and books a new visit linked to it, which is what keeps a rain
    // delay visible in the season's numbers.
    // Scoped to THIS row: every scheduled visit in the thread carries its own disclosure, so the
    // explanation legitimately appears once per row.
    await expect(form.getByText(/books a.*new visit.*and marks this one skipped/i)).toBeVisible()

    await page.locator(`#reschedule-date-${visitId}`).fill('2026-09-22')
    await page.locator(`#reschedule-reason-${visitId}`).selectOption('rain')
    // Rain needs NO billability answer — it is never billable and the domain layer forces false.
    // Reassigning to the other crew, because a rained-out route often comes back on another crew's
    // day.
    await page.locator(`#reschedule-crew-${visitId}`).selectOption({ label: 'Crew B' })

    await form.getByRole('button', { name: 'Move to the new date' }).click()

    // The original row becomes the rain-delay chain: skipped, not billed, linked to its replacement.
    const movedRow = page.locator('li').filter({ hasText: note }).first()
    await expect(movedRow).toContainText('skipped')
    await expect(movedRow).toContainText(/Rescheduled to/)

    const sql = connect()
    try {
      const originals = await sql`
        select status, skip_reason, is_billable, scheduled_date::text as scheduled_date,
               rescheduled_to_visit_id
        from visits where id = ${visitId}
      `
      const original = originals[0]
      // THE ORIGINAL KEEPS ITS OWN DATE. Overwriting it would erase the fact that rain caused a
      // delay, and "how many mows did rain cost us in July" becomes unanswerable.
      // `scheduled_date::text`, so this is the stored calendar day and not a Date rendered in the
      // worker's timezone — which read as Sep 17 west of UTC.
      expect(original?.scheduled_date).toBe('2026-09-18')
      expect(original?.status).toBe('skipped')
      expect(original?.skip_reason).toBe('rain')
      // Forced false by the domain layer regardless of what was submitted: billing a customer for
      // rain loses the account.
      expect(original?.is_billable).toBe(false)
      expect(original?.rescheduled_to_visit_id).not.toBeNull()

      const replacements = await sql`
        select status, scheduled_date::text as scheduled_date, crew_id, assigned_crew
        from visits where id = ${String(original?.rescheduled_to_visit_id)}
      `
      const replacement = replacements[0]
      expect(replacement?.status).toBe('scheduled')
      expect(replacement?.scheduled_date).toBe('2026-09-22')
      // THE REASSIGNMENT, as a consistent PAIR. The label is resolved server-side from the crew id,
      // so it cannot name a crew other than `crew_id` points at.
      expect(replacement?.assigned_crew).toBe('Crew B')
      expect(replacement?.crew_id).not.toBeNull()
    } finally {
      await sql.end()
    }
  })

  test('a reschedule for a customer request refuses to guess whether it is still billable', async ({
    page,
  }) => {
    const property = await firstProperty()
    const note = testNote('billability')

    await page.goto(`/properties/${property.id}/visits/new`)
    await page.getByLabel('Division').selectOption({ label: 'Lawncare' })
    await page.getByLabel('Scheduled date').fill('2026-09-19')
    await page.getByLabel('Crew', { exact: true }).selectOption({ label: 'Crew A' })
    await page.getByLabel('Note for the crew').fill(note)
    await page.getByRole('button', { name: 'Book this job' }).click()
    await expect(page.getByText(note)).toBeVisible()

    const created = await readVisitByNote(note)
    const visitId = String(created?.id)

    // SCOPED BY VISIT ID, not by `filter({ hasText: note })`. Every control inside this component
    // carries the visit's id in its own id attribute, which is a stable handle; the note-filtered
    // listitem is not, because a successful action revalidates the thread and re-renders every row.
    // Getting this wrong is not a flaky test — it is a test that POSTS TO THE WRONG VISIT, and the
    // first version of this spec skipped a SEEDED visit that way while asserting on its own.
    const form = page.locator(`form:has(#reschedule-date-${visitId})`)
    await page
      .locator(`li:has(#reschedule-date-${visitId}) summary`)
      .filter({ hasText: 'Move to another day' })
      .click()
    await page.locator(`#reschedule-date-${visitId}`).fill('2026-09-23')
    // A locked gate is billable if it was the customer's error and not if it was ours, so the domain
    // layer REFUSES to default it — defaulting either way quietly bills or forgives real money.
    await page.locator(`#reschedule-reason-${visitId}`).selectOption('gate_locked_no_access')
    // Deliberately answering neither radio.
    await form.getByRole('button', { name: 'Move to the new date' }).click()

    // REJECTED, with the question asked rather than an assumption made.
    await expect(page.getByText(/Billability depends on the circumstances/i)).toBeVisible()

    // AND THE FORM STILL HOLDS WHAT WAS TYPED. This is the regression guard for the defect this spec
    // found: React 19 resets a form after its action completes, so the restored values were written and
    // then wiped, and the operator was asked to retype the date and reason to answer a question about
    // billability. Since this rejection is GUARANTEED for these two reasons, losing the form here would
    // make the reasons that need the most care the most tedious to record.
    await expect(page.locator(`#reschedule-date-${visitId}`)).toHaveValue('2026-09-23')
    await expect(page.locator(`#reschedule-reason-${visitId}`)).toHaveValue('gate_locked_no_access')

    // And nothing moved: the original is still scheduled on its own date.
    let row2 = await readVisitByNote(note)
    expect(row2?.status).toBe('scheduled')
    expect(row2?.rescheduled_to_visit_id).toBeNull()

    // Answering it lets the move through, and the answer is STORED rather than defaulted.
    // `exact`, because "Bill it" substring-matches "Don’t bill it" — and checking the wrong radio
    // here would assert that a non-billable answer stored `true`.
    // Scoped to THIS visit's form: every scheduled visit in the thread renders its own radios, and
    // checking another row's would move a visit this spec did not create.
    await form.getByRole('radio', { name: 'Bill it', exact: true }).check()
    await form.getByRole('button', { name: 'Move to the new date' }).click()

    // WAIT FOR THE FORM TO GO, not for the row text. A successful reschedule leaves the original
    // `skipped`, which is terminal, so `VisitScheduleActions` renders nothing and this form unmounts —
    // that disappearance is the success signal and it is what the DB read below must not race. Asserting
    // on the row's text instead read the OLD render and passed before the write had landed.
    await expect(form).toHaveCount(0)

    row2 = await readVisitByNote(note)
    expect(row2?.status).toBe('skipped')
    expect(row2?.skip_reason).toBe('gate_locked_no_access')
    expect(row2?.is_billable).toBe(true)
  })

  test('a terminal visit offers no scheduling controls at all', async ({ page }) => {
    const propertyId = await propertyWithCompletedVisits()

    await page.goto(`/properties/${propertyId}`)

    // A completed visit cannot be cancelled or moved — the domain layer rejects it, so offering the
    // control would be an affordance whose only outcome is an error message. Seeded completed visits
    // exist on this property's thread; none of their rows may carry the disclosures.
    const completed = page.locator('li').filter({ hasText: 'completed' })
    const count = await completed.count()
    expect(count).toBeGreaterThan(0)
    for (let i = 0; i < count; i += 1) {
      await expect(completed.nth(i).getByText('Cancel this visit')).toHaveCount(0)
      await expect(completed.nth(i).getByText('Move to another day')).toHaveCount(0)
    }
  })
})
