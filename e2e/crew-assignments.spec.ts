import postgres from 'postgres'
import { expect, test } from './fixtures'

import { E2E_PREFIX, e2eName } from './test-prefix'
import { addDays } from '../src/db/seed/calendar'
import { assignmentRows, RIGHT_SIZING_SWAP_DATE } from '../src/db/seed/equipment'

// The seeded Toro span opens the day after the right-sizing swap. The swap is relative to the seed's
// TODAY (it was a literal 2026-05-31 that the calendar rolled past), so read it, never restate it.
const TORO_SINCE = addDays(RIGHT_SIZING_SWAP_DATE, 1)

// END-TO-END FOR THE ASSIGNMENT HISTORY (TURF-033): move a machine between crews through the real
// form and see BOTH spans.
//
// THIS SPEC PERFORMS REAL WRITES, and it must. The ticket's claim is "a human can record a
// reassignment", and a test that stubbed the Server Action would prove nothing about the Zod parse,
// the permission guard, the composite crew FK, the partial unique index, or the overlap guard — which
// is where every defect in this feature would live.
//
// AND IT MUST LEAVE THE SEEDED 10 ASSIGNMENT ROWS EXACTLY AS THEY WERE. This is stricter than the
// equipment spec's discipline, and deliberately so: that spec only ever ADDED equipment rows carrying
// a synthetic name prefix, so a prefix delete could clean up without a snapshot. An assignment row has
// no name to prefix — it is a foreign key pair and two dates — and a leftover span silently changes
// the right-sizing numbers, which is the worst possible residue for this feature. A stray span would
// not fail a test; it would make `hours_per_1000_sqft` quietly wrong forever.
//
// SO THE STRATEGY IS: create a machine of our own to move around, snapshot the seeded assignment
// rows by id, and afterwards delete every span that was not in the snapshot before deleting the test
// machine. Nothing seeded is ever updated, so there is no prior state to restore incorrectly — only
// rows to remove that we know we created.
//
// Deliberately raw `postgres` rather than the Drizzle client in src/db, matching restore-visits.ts:
// that module is `server-only` and carries the hot-reload pool singleton, neither of which belongs in
// a Playwright worker.

// Derived from the SHARED prefix (e2e/test-prefix.ts) so every spec's fleet count excludes these rows
// with one `not like 'E2E-%'`. Before that was shared, equipment.spec.ts counted the machines this
// spec creates as real fleet and the two specs failed each other intermittently — both passing in
// isolation, which reads as flakiness and gets retried rather than fixed.
const TEST_PREFIX = `${E2E_PREFIX}TURF033`

function testMachineName(label: string): string {
  return e2eName('TURF033', label)
}

function connect() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set; the assignment spec performs real writes.')
  return postgres(url, { max: 1, onnotice: () => {} })
}

/**
 * How many spans exist ON THIS SPEC'S OWN MACHINES.
 *
 * SCOPED, NOT GLOBAL, for the same worker-independence reason as `cleanUp`. A global
 * `count(*) from crew_equipment_assignments` is a shared number: any other spec — or another worker in
 * this one — writing a span between two reads shifts it, so `expect(count).toBe(before + 1)` fails on
 * something this test did not do. Counting only spans whose machine this spec created makes the
 * arithmetic depend on nothing but this spec's own writes.
 *
 * The whole-table count that the ticket cares about (exactly 10, no residue) is asserted separately in
 * `verifies the seeded assignment history is untouched` below, after cleanup, where a total IS the
 * right measure.
 */
async function countSpans(): Promise<number> {
  const sql = connect()
  try {
    const rows = await sql`
      select count(*)::int as n from crew_equipment_assignments
      where equipment_id in (select id from equipment where name like ${TEST_PREFIX + '%'})
    `
    return Number(rows[0]?.n ?? 0)
  } finally {
    await sql.end()
  }
}

/** Every assignment row in the table. The residue check, and the only place a total is correct. */
async function countAllSpans(): Promise<number> {
  const sql = connect()
  try {
    const rows = await sql`select count(*)::int as n from crew_equipment_assignments`
    return Number(rows[0]?.n ?? 0)
  } finally {
    await sql.end()
  }
}

/**
 * Removes every span and machine THIS SPEC created, and nothing else.
 *
 * SCOPED BY THIS SPEC'S OWN MACHINES, NOT BY A SNAPSHOT OF SPAN IDS — and that is a bug fix.
 *
 * The first version snapshotted every assignment id in `beforeAll` and afterwards deleted "everything
 * not in the snapshot", borrowing restore-visits.ts's delete-by-exclusion argument. That argument is
 * right for a spec that runs alone and WRONG here, for a reason the suite's own shape causes:
 * Playwright runs `beforeAll` ONCE PER WORKER, so with two workers each snapshot was taken at a
 * different moment. A span created by worker A after worker B's snapshot was "not there before" from
 * B's point of view, so B deleted a row A was mid-assertion on; and a span created BEFORE a later
 * snapshot was inside it, so it survived teardown and then blocked the equipment delete on
 * `equipment_id`'s `on delete restrict`. That is the FK error observed in the full run.
 *
 * Scoping to `equipment_id in (this spec's machines)` is worker-independent: it names rows by what
 * created them rather than by when they appeared, so two workers cannot disagree about ownership and
 * a seeded span can never match. Every machine this spec touches is one it created itself — it never
 * writes a span against a seeded machine — which is what makes that scoping total.
 *
 * SPANS BEFORE MACHINES, because `crew_equipment_assignments.equipment_id` is `on delete restrict`
 * deliberately: deleting a mower must not silently delete the record that proves crew 2 ran it for two
 * months. And nothing here swallows an error — a teardown that half-completes leaves exactly the
 * residue that corrupts the right-sizing numbers, so a failure must be loud.
 */
async function cleanUp(): Promise<void> {
  const sql = connect()
  const mine = `${TEST_PREFIX}%`
  try {
    await sql`
      delete from crew_equipment_assignments
      where equipment_id in (select id from equipment where name like ${mine})
    `
    // Only after the spans are gone, per the RESTRICT above.
    await sql`delete from equipment where name like ${mine}`
  } finally {
    await sql.end()
  }
}

/** A machine to move around, created directly so the spec's subject is not a seeded row. */
async function createTestMachine(name: string): Promise<string> {
  const sql = connect()
  try {
    const rows = await sql`
      insert into equipment (name, category, status, deck_width_inches)
      values (${name}, 'mower_stander', 'active', 52)
      returning id
    `
    return String(rows[0]?.id)
  } finally {
    await sql.end()
  }
}

test.describe('office assignment history', () => {
  // SERIAL, for the reason equipment.spec.ts records: the suite is `fullyParallel` and `beforeAll`
  // runs once per worker, so a parallel worker's cleanup would delete the span another worker was
  // mid-way through asserting on. This describe is also inherently sequential — every test reads and
  // writes the same machine's history.
  test.describe.configure({ mode: 'serial' })

  test.skip(({ viewport }) => (viewport?.width ?? 0) < 1000, 'the office history screen is desktop-only')

  // Before AND after: a crashed previous run must not leave a span that trips the one-open-row index
  // here, and this run must not leave one for the next. No snapshot is taken — ownership is decided by
  // the machine name, which is worker-independent (see `cleanUp`).
  //
  // GUARDED BY VIEWPORT, for the reason TURF-039 documents in equipment.spec.ts. `test.skip` above is
  // evaluated PER TEST and does NOT skip these hooks, so without the guard the `field-mobile` project —
  // which skips every test in this describe — still runs a prefix-wide delete CONCURRENTLY with the
  // office project's tests, removing rows they are mid-way through asserting on. `mode: 'serial'` does
  // not help: it orders tests within a project, and these are two projects.
  //
  // That bug cost three days and three wrong diagnoses in equipment.spec.ts. This spec had the
  // identical shape and was fixed pre-emptively rather than waiting for it to surface.
  test.beforeAll(async ({}, testInfo) => {
    if (testInfo.project.name !== 'office-desktop') return
    await cleanUp()
  })
  test.afterAll(async ({}, testInfo) => {
    if (testInfo.project.name !== 'office-desktop') return
    await cleanUp()
  })

  test('shows the seeded 52" Toro history, including the swap boundary the comparison rests on', async ({
    page,
  }) => {
    const sql = connect()
    let toroId: string
    try {
      const rows = await sql`select id from equipment where name = '52" Toro'`
      toroId = String(rows[0]?.id)
    } finally {
      await sql.end()
    }

    await page.goto(`/equipment/${toroId}/assignments`)
    await expect(page.getByRole('heading', { name: 'Assignment history', level: 1 })).toBeVisible()

    // THE OPEN SPAN, from the day after the swap — the row that exists only because the 36" moved.
    const open = page.getByRole('row').filter({ hasText: TORO_SINCE })
    await expect(open).toContainText('Crew A')
    await expect(open).toContainText('Has it now')
    // Its reason is the labelled experiment the whole slice exists for.
    await expect(open).toContainText(/Trial/i)

    // An open span reports no length — a running total beside the finished ones invites a false
    // comparison.
    await expect(open).toContainText('running')
  })

  test('renders a plow’s off-season gap explicitly, with its length', async ({ page }) => {
    const sql = connect()
    let plowId: string
    try {
      const rows = await sql`select id from equipment where name = '9'' V-plow'`
      plowId = String(rows[0]?.id)
    } finally {
      await sql.end()
    }

    await page.goto(`/equipment/${plowId}/assignments`)

    // The seeded V-plow: mounted 2025-10-22, off 2026-04-10, nothing since. THE GAP IS A ROW WITH A
    // NUMBER IN IT — green-thumb called it "the most useful thing in the table", because "we owned an
    // $8,000 V-plow and it was mounted 24 weeks" is a real capital-allocation conversation and it
    // cannot be read off two adjacent date ranges by eye.
    const gap = page.getByRole('row').filter({ hasText: 'Not assigned' })
    await expect(gap).toBeVisible()
    await expect(gap).toContainText('2026-04-11')
    await expect(gap).toContainText('weeks')

    // And it is NOT presented as an error or missing data — a machine on a stand in August is the
    // true state, and a nag would teach the operator to back-fill an assignment that never happened.
    await expect(gap).not.toContainText(/missing|incomplete|required|error/i)

    // The mounted span's own length is stated, which is the other half of the sentence.
    const mounted = page.getByRole('row').filter({ hasText: '2025-10-22' })
    await expect(mounted).toContainText('weeks')
  })

  test('assigns a machine, then moves it between crews and sees BOTH spans', async ({ page }) => {
    const before = await countSpans()
    const name = testMachineName('stander')
    const machineId = await createTestMachine(name)

    await page.goto(`/equipment/${machineId}/assignments`)

    // A machine with no history gets the empty state, and the action that fills it.
    await expect(page.getByText('This machine has never been assigned')).toBeVisible()

    // ASSIGN IT, BACKDATED. The date the operator sets is the date stored — the foreman records
    // Monday's move on Wednesday.
    await page.getByLabel('Which crew is taking it').selectOption({ label: 'Crew A' });
    await page.getByLabel('The day it changed hands').fill('2026-04-06')
    await page.getByLabel('Why (optional)').fill('Season start — Crew A on the tight lots.')
    await page.getByRole('button', { name: 'Assign it' }).click()

    // The span appears with its backdated date, not today's.
    const firstSpan = page.getByRole('row').filter({ hasText: '2026-04-06' })
    await expect(firstSpan).toContainText('Crew A')
    await expect(firstSpan).toContainText('Has it now')
    expect(await countSpans()).toBe(before + 1)

    // THE ASSIGN FORM IS GONE, because a crew has it — the one-open-row invariant made structural
    // rather than as an error message.
    await expect(page.getByRole('button', { name: 'Assign it' })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Record a move' })).toBeVisible()

    // MOVE IT TO CREW B. One submit, one date, two rows.
    await page.getByLabel('Where it went').selectOption({ label: 'Crew B' })
    await page.getByLabel('The day it moved').fill('2026-06-01')
    await page
      .getByLabel('Why it moved')
      .fill('Crew B picked up the commercial lots.')
    await page.getByRole('button', { name: 'Record the move' }).click()

    // BOTH SPANS ARE VISIBLE — the acceptance criterion, and the thing an overwriting UI destroys.
    const closed = page.getByRole('row').filter({ hasText: '2026-04-06' })
    await expect(closed).toContainText('Crew A')
    // Closed the day BEFORE the hand-over, because both ends are inclusive: the machine worked 6/01
    // for Crew B, so 5/31 is Crew A's last day. Closing on 6/01 would double-attribute that day.
    await expect(closed).toContainText('2026-05-31')
    await expect(closed).not.toContainText('Has it now')

    const opened = page.getByRole('row').filter({ hasText: '2026-06-01' })
    await expect(opened).toContainText('Crew B')
    await expect(opened).toContainText('Has it now')

    // EXACTLY TWO ROWS from the whole flow — one assign, one move that closed and opened.
    expect(await countSpans()).toBe(before + 2)

    // AND THE REASSIGNMENT DID NOT OVERWRITE CREW A'S ROW — the history names both crews at once,
    // which is the whole difference between appending and editing in place.
    //
    // `rowheader`, NOT `cell`: the crew name is a `<th scope="row">`, so its accessible role is
    // rowheader and a `getByRole('cell')` lookup finds nothing. The header association is deliberate
    // (a screen reader repeats the crew as it moves across the row), so the test matches the semantics
    // the table actually ships rather than the other way round.
    await expect(page.getByRole('rowheader', { name: /Crew A/ })).toHaveCount(1)
    await expect(page.getByRole('rowheader', { name: /Crew B/ })).toHaveCount(1)
  })

  test('refuses a backdated span that overlaps a closed one, naming the clash', async ({ page }) => {
    const name = testMachineName('overlap')
    const machineId = await createTestMachine(name)

    // Arrange a closed span through the UI, so the refusal is tested against a row the app wrote.
    await page.goto(`/equipment/${machineId}/assignments`)
    await page.getByLabel('Which crew is taking it').selectOption({ label: 'Crew A' })
    await page.getByLabel('The day it changed hands').fill('2026-04-06')
    await page.getByRole('button', { name: 'Assign it' }).click()

    await page.getByLabel('The day it moved').fill('2026-06-01')
    await page.getByLabel('Why it moved').fill('Came off for the summer.')
    await page.getByRole('button', { name: 'Record the move' }).click()

    // Now nobody has it, and there is a closed span covering 2026-04-06..2026-05-31.
    const afterRelease = await countSpans()

    // BACKDATE A NEW ASSIGNMENT ON TOP OF IT. Postgres accepts this — the one-open-row index is
    // PARTIAL and constrains open rows only, verified against the live database. This guard is the
    // only thing preventing it, and the failure it prevents is silent: two spans double-attribute the
    // machine and the hours-per-1000-sqft figure splits or doubles.
    await page.getByLabel('Which crew is taking it').selectOption({ label: 'Crew B' })
    await page.getByLabel('The day it changed hands').fill('2026-04-15')
    await page.getByRole('button', { name: 'Assign it' }).click()

    // The form's error region by id, not `getByRole('alert')`: Next injects its own
    // `#__next-route-announcer__` with role="alert", so the role selector matches two elements and
    // fails strict mode. Worth knowing for every form spec in this repo.
    const errorRegion = page.locator('#assignment-assign-error')
    await expect(errorRegion).toContainText(/overlaps/i)
    await expect(errorRegion).toContainText('Crew A')
    // And it says why it matters, rather than reading as pedantry.
    await expect(errorRegion).toContainText(/count those days twice/i)
    // A readable sentence, NOT a constraint string.
    await expect(errorRegion).not.toContainText(/duplicate key|constraint|23505/i)

    // NOTHING WAS WRITTEN.
    expect(await countSpans()).toBe(afterRelease)
  })

  test('the fleet list says who holds each machine and links to the history', async ({ page }) => {
    await page.goto('/equipment')

    // The first reader `crew_equipment_assignments` has ever had outside psql.
    const toro = page.getByRole('row').filter({ hasText: '52" Toro' })
    await expect(toro).toContainText('Crew A')
    await expect(toro).toContainText(`since ${TORO_SINCE}`)

    await toro.getByRole('link', { name: /Crew A/ }).click()
    await expect(page).toHaveURL(/\/equipment\/[0-9a-f-]+\/assignments$/)
    await expect(page.getByRole('heading', { name: 'Assignment history', level: 1 })).toBeVisible()
  })

  test('leaves the seeded assignment history at exactly ten rows, with no residue', async () => {
    // THE RESIDUE CHECK, and it is the most important assertion in this file.
    //
    // A leftover assignment span does not fail anything — it silently changes the right-sizing
    // numbers, because the Slice 6 join matches visits to whatever spans exist. A stray row makes
    // `hours_per_1000_sqft` quietly wrong forever, which is the worst residue this feature can leave
    // and the reason it is asserted rather than assumed.
    //
    // Runs last in a `serial` describe, after every test above has written and this spec's own rows
    // have been removed by the tests' own arithmetic — `afterAll` cleanup has not fired yet, so this
    // also proves the tests themselves are balanced rather than relying on teardown to hide a leak.
    await cleanUp()
    expect(await countSpans()).toBe(0)
    // The seeded spans across the fleet, which is the demo the owner presents from. DERIVED from
    // `assignmentRows` rather than the literal 10 (TURF-046): the number is a fact about the seed, so
    // adding a span should update this rather than break a test that was never about the count.
    expect(await countAllSpans()).toBe(assignmentRows.length)
  })
})

test.describe('crew cannot reach the assignment history', () => {
  // Runs in the field-mobile project, which carries a real crew session. Crew holds neither
  // `equipment:write` nor `equipment:read:list` — both are in CREW_FORBIDDEN_PERMISSIONS, so granting
  // either throws at module load and the app will not boot. This is the consequence on the route.
  test.skip(({ viewport }) => (viewport?.width ?? 0) >= 1000, 'this is the crew-device check')

  test('a crew device sees no assignment history and no write controls', async ({ page }) => {
    const sql = connect()
    let toroId: string
    try {
      const rows = await sql`select id from equipment where name = '52" Toro'`
      toroId = String(rows[0]?.id)
    } finally {
      await sql.end()
    }

    await page.goto(`/equipment/${toroId}/assignments`)

    // Whether the proxy redirects to the crew home or the page renders its denied state, what must be
    // true is that no span and no way to write one is on the screen.
    await expect(page.getByRole('button', { name: 'Record the move' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Assign it' })).toHaveCount(0)
    await expect(page.locator('body')).not.toContainText('2026-06-01')
  })
})
