import postgres from 'postgres'
import { expect, test } from './fixtures'

import { E2E_LIKE, E2E_PREFIX, e2eName } from './test-prefix'

// END-TO-END FOR THE FLEET RECORD (TURF-032): create a machine through the real form and see it in
// the real list.
//
// THIS SPEC PERFORMS A REAL WRITE, and it must. The ticket's claim is "an operator can add a
// machine", and a test that stubbed the Server Action would prove nothing about the Zod parse, the
// permission guard, the unique index, or the `equipment_deck_width_mowers_only` check — which is
// where three of this ticket's defects would live.
//
// AND IT MUST LEAVE THE SEEDED 16 ROWS EXACTLY AS THEY WERE. The seeded fleet is the demo the owner
// presents from, and an earlier agent's e2e walked a whole route and destroyed the seeded day, which
// is why `restore-visits.ts` exists. This spec is deliberately shaped so no such fixture is needed:
//
//   * It only ever ADDS rows. It never edits, deletes, or re-parents a seeded machine, so there is
//     no prior state to snapshot and nothing a failed restore could corrupt.
//   * Every row it creates carries a distinguishable name prefix, and the cleanup deletes BY THAT
//     PREFIX ONLY. It cannot reach a seeded row even if the assertions fail halfway through.
//   * The name is also unique per run, so a leftover row from a crashed previous run cannot trip
//     `equipment_name_unique_ci` and fail the next run for the wrong reason.
//
// A hard DELETE rather than a soft one, and that is correct HERE and nowhere in the app: the app
// never deletes a machine because the assignment history joins to it, but a test row has no history
// and leaving it soft-deleted would still count against `equipment_name_unique_ci`'s partial index
// and clutter the demo's own status filters.
//
// Deliberately raw `postgres` rather than the Drizzle client in src/db, matching restore-visits.ts:
// that module is `server-only` and carries the hot-reload pool singleton, neither of which belongs
// in a Playwright worker.

// THE PREFIX IS NOW SHARED (e2e/test-prefix.ts), AND THAT IS A BUG FIX.
//
// This spec used to own a private `E2E-TURF032` prefix and count the real fleet as "everything not
// matching MY prefix". That is correct exactly as long as this is the only spec creating equipment.
// When crew-assignments.spec.ts began creating `E2E-TURF033` machines for TURF-033, those rows counted
// as REAL FLEET here and the assertion below drifted — 81 passed / 2 failed against a baseline of
// 78/0, with different tests failing each run and both specs passing in isolation. A shared-database
// race, not a logic bug, and the kind that gets written off as flakiness.
//
// One common `E2E-` prefix means `not like 'E2E-%'` excludes every spec's rows including specs that do
// not exist yet, so the next author inherits the exclusion rather than having to remember it.
const TEST_PREFIX = `${E2E_PREFIX}TURF032`

/** A name unique to this run, so a leftover row cannot fail the next run on the unique index. */
function testMachineName(label: string): string {
  return e2eName('TURF032', label)
}

function connect() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set; the equipment spec performs a real write.')
  // One connection, closed by the caller. `max: 1` keeps a Playwright worker from competing with
  // the dev server for a small instance's connection limit.
  return postgres(url, { max: 1, onnotice: () => {} })
}

/**
 * Deletes every row this spec could have created, and nothing else.
 *
 * SCOPED TO THIS SPEC'S OWN PREFIX (`E2E-TURF032`), not to the shared `E2E-` one. That asymmetry with
 * `countRealMachines` above is deliberate and is the whole point: a spec must EXCLUDE every other
 * spec's rows when counting, and must DELETE only its own. A teardown keyed on the shared prefix would
 * wipe another spec's in-flight machine, which is the same race in the other direction.
 *
 * ASSIGNMENT ROWS GO FIRST, because `crew_equipment_assignments.equipment_id` is `on delete restrict`
 * — deliberately, so deleting a machine can never silently delete the history that proves what it did.
 * A machine this spec created has no assignment history today, but the ordering is stated rather than
 * assumed: the moment a test here assigns one, an unordered teardown fails on the FK and leaves the
 * row behind.
 *
 * AND IT FAILS LOUDLY. Nothing here is wrapped in a try/catch that swallows: a teardown that
 * half-completes leaves exactly the residue that corrupts the right-sizing numbers, and a silent
 * partial cleanup is worse than a red run.
 */
async function deleteTestMachines(): Promise<void> {
  const sql = connect()
  const mine = `${TEST_PREFIX}%`
  try {
    await sql`
      delete from crew_equipment_assignments
      where equipment_id in (select id from equipment where name like ${mine})
    `
    // Detach next: a test machine could be a parent of another test machine, and
    // `parent_equipment_id` is `on delete set null` so this is belt-and-braces rather than
    // required. It also guarantees the delete cannot fail on ordering.
    await sql`
      update equipment set parent_equipment_id = null
      where parent_equipment_id in (select id from equipment where name like ${mine})
    `
    // The `like` is anchored at the start on a prefix no operator name begins with. A seeded row
    // cannot match.
    await sql`delete from equipment where name like ${mine}`
  } finally {
    await sql.end()
  }
}

/**
 * The seeded fleet, so the spec can assert it was left alone.
 *
 * EXCLUDES EVERY E2E PREFIX, NOT JUST THIS SPEC'S — the fix for the cross-spec race described at the
 * top. `E2E-%` covers `E2E-TURF032`, `E2E-TURF033`, and whatever the next spec calls itself, so a
 * machine another spec has in flight is never counted as part of the real fleet.
 */
async function countRealMachines(): Promise<number> {
  const sql = connect()
  try {
    const rows = await sql`
      select count(*)::int as n from equipment
      where deleted_at is null and name not like ${E2E_LIKE}
    `
    return Number(rows[0]?.n ?? 0)
  } finally {
    await sql.end()
  }
}

test.describe('office equipment list', () => {
  // SERIAL, AND THIS IS A BUG FIX RATHER THAN CAUTION. The suite is `fullyParallel`, and Playwright
  // runs `beforeAll` ONCE PER WORKER — so with two workers, worker B's cleanup wiped the row worker A
  // had just created and was part-way through editing. The edit test then clicked a link to a row
  // that no longer existed and timed out waiting for a form that was never going to render, which
  // reads as "the edit page is broken" and is not.
  //
  // The alternative — every test deleting only the exact names it created — leaves the prefix wipe
  // unable to clear a crashed run's leftovers, and those accumulate in the owner's demo. Serial keeps
  // the wipe safe AND keeps it total. This describe is also inherently sequential in spirit: every
  // test reads the same fleet list.
  test.describe.configure({ mode: 'serial' })

  test.skip(({ viewport }) => (viewport?.width ?? 0) < 1000, 'the fleet list is desktop-only')

  // Before AND after: a crashed previous run must not leave a row that fails this one, and this run
  // must not leave one for the next.
  //
  // GUARDED BY PROJECT, AND THIS IS THE FIX FOR THE SUITE'S LONGEST-RUNNING FAILURE (TURF-039).
  //
  // `test.skip` above is evaluated PER TEST, at run time — it does not skip the hooks. So the
  // `field-mobile` project, which skips every test in this describe, still ran `beforeAll` and
  // `afterAll`, and its prefix-wide `delete from equipment where name like 'E2E-TURF032%'` fired
  // CONCURRENTLY with the office project's tests. It deleted the machine the duplicate-name test had
  // just created, so the second submit found nothing to collide with, was accepted, and redirected to
  // the list — which is exactly the observed failure: the assertion waiting on a form error while
  // sitting on the equipment list.
  //
  // `mode: 'serial'` does not help, because it orders tests WITHIN a project and these are two
  // projects. Nor did pointing the suite at `turfops_demo`: the contention was never between the suite
  // and the app, it was the suite against itself.
  //
  // Keyed on the PROJECT NAME rather than the viewport, matching photos.spec.ts, which had this right
  // already. `testInfo` is reachable in a hook where the describe-level skip callback only receives
  // fixtures — and "office-desktop owns these rows" is the actual rule, where the viewport is a proxy
  // for it. One idiom across every spec that mutates shared state.
  test.beforeAll(async ({}, testInfo) => {
    if (testInfo.project.name !== 'office-desktop') return
    await deleteTestMachines()
  })
  test.afterAll(async ({}, testInfo) => {
    if (testInfo.project.name !== 'office-desktop') return
    await deleteTestMachines()
  })

  test('shows the seeded fleet, grouped by kind, with carriers resolved', async ({ page }) => {
    await page.goto('/equipment')

    await expect(page.getByRole('heading', { name: 'Equipment', level: 1 })).toBeVisible()

    // THE SEEDED ROWS, by the names the operator actually uses. The 52" Toro rides on the Mowing
    // trailer, which is the gear-to-carrier half of `parent_equipment_id`.
    const toro = page.getByRole('row').filter({ hasText: '52" Toro' })
    await expect(toro).toContainText('Stand-on mower')
    await expect(toro).toContainText('Mowing trailer')
    // THE right-sizing dimension, rendered where the comparison is made.
    await expect(toro).toContainText('52')

    // A FREE-STANDING MACHINE IS NOT FLAGGED AS INCOMPLETE. It is August: the plows are off the
    // trucks and on a stand in the shop, and that is the true state. The row must not say
    // "Missing", "Incomplete", or "Unassigned carrier".
    const plow = page.getByRole('row').filter({ hasText: "9' V-plow" })
    await expect(plow).toContainText('Plow blade')
    await expect(plow).not.toContainText(/missing|incomplete|required/i)

    // The backpack blower is the one seeded machine in the shop, and it is INSIDE the default view
    // rather than filtered out of it.
    await expect(page.getByRole('row').filter({ hasText: 'Backpack blower' })).toContainText(
      'In the shop',
    )

    // The sold leaf loader is NOT in the default fleet view — it stays joinable forever, but a list
    // of every machine ever owned is noise.
    await expect(page.getByRole('row').filter({ hasText: 'Leaf loader' })).toHaveCount(0)
  })

  test('the status filter is a shareable URL that reaches sold machines', async ({ page }) => {
    // Straight to the URL, not by clicking: the filter being a plain link is the reason a filtered
    // view is shareable and works with JS off, so the URL is the contract worth testing.
    await page.goto('/equipment?status=sold')
    await expect(page.getByRole('row').filter({ hasText: 'Leaf loader' })).toContainText('Sold')
    // And the active machines are gone from this scope.
    await expect(page.getByRole('row').filter({ hasText: 'Truck 1' })).toHaveCount(0)
  })

  test('a stale bookmark takes the default instead of erroring', async ({ page }) => {
    const response = await page.goto('/equipment?status=nope&sort=zzz&group=bogus&dir=sideways')
    // 200, not 500. A hand-typed or bookmarked URL is an ordinary event.
    expect(response?.status()).toBe(200)
    await expect(page.getByRole('row').filter({ hasText: 'Truck 1' })).toBeVisible()
  })

  test('creates a machine through the form and sees it in the list', async ({ page }) => {
    const before = await countRealMachines()
    const name = testMachineName('stander')

    await page.goto('/equipment');

    // The empty state's action and the header action are the same route.
    await page.getByRole('link', { name: 'Add a machine' }).click()
    await expect(page).toHaveURL(/\/equipment\/new$/)

    await page.getByLabel('What the crew calls it').fill(name)

    // THE 21-VALUE CATEGORY PICKER, and the assertion that it is GROUPED rather than a flat wall —
    // the ticket's requirement. A native <select> with five <optgroup>s, so the groups are real DOM
    // and assertable rather than a styling choice.
    const category = page.getByLabel('What kind of machine')
    await expect(category.locator('optgroup')).toHaveCount(5)
    await expect(category.locator('option')).toHaveCount(21)
    await expect(category.locator('optgroup').nth(0)).toHaveAttribute('label', 'Mowing')
    await expect(category.locator('optgroup').nth(2)).toHaveAttribute('label', 'Snow')
    await category.selectOption('mower_stander')

    // The deck width appears only for a mower — mirroring `equipment_deck_width_mowers_only`.
    await page.getByLabel('Deck width (inches)').fill('52')

    // THE CARRIER PICKER OFFERS CARRIERS ONLY, and its first option is the free-standing one. A
    // trimmer must not be offerable as something to mount a mower on.
    const carrier = page.getByLabel('Rides on / mounted to')
    await expect(carrier.locator('option').first()).toHaveText('Nothing — free-standing')
    await expect(carrier.locator('option', { hasText: 'Mowing trailer' })).toHaveCount(1)
    await expect(carrier.locator('option', { hasText: 'Stihl trimmer' })).toHaveCount(0)
    await carrier.selectOption({ label: 'Mowing trailer' })

    await page.getByLabel('Purchase price').fill('4200.00')

    await page.getByRole('button', { name: 'Add to the fleet' }).click()

    // A success REDIRECTS to the list, and the new machine is on it with its carrier resolved.
    await expect(page).toHaveURL(/\/equipment$/)
    const created = page.getByRole('row').filter({ hasText: name })
    await expect(created).toBeVisible()
    await expect(created).toContainText('Stand-on mower')
    await expect(created).toContainText('Mowing trailer')
    await expect(created).toContainText('In service')
    await expect(created).toContainText('$4,200.00')

    // THE SEEDED FLEET IS UNTOUCHED. This is the assertion that keeps the demo alive: the spec added
    // one row and changed none.
    expect(await countRealMachines()).toBe(before)
  })

  test('edits a machine: sets the lifecycle and CLEARS the carrier', async ({ page }) => {
    const name = testMachineName('plow')

    // Arrange through the UI rather than SQL, so the edit runs against a row the app itself created.
    await page.goto('/equipment/new')
    await page.getByLabel('What the crew calls it').fill(name)
    await page.getByLabel('What kind of machine').selectOption('plow')
    await page.getByLabel('Rides on / mounted to').selectOption({ label: 'Truck 1 (F-250)' })
    await page.getByRole('button', { name: 'Add to the fleet' }).click()

    const row = page.getByRole('row').filter({ hasText: name })
    await expect(row).toContainText('Truck 1 (F-250)')

    await row.getByRole('link', { name }).click()
    await expect(page).toHaveURL(/\/equipment\/[0-9a-f-]+\/edit$/)

    // THE ROW BEING EDITED IS NOT OFFERED AS ITS OWN CARRIER — the acceptance criterion. The DB
    // check is the backstop; the option is never rendered.
    const carrier = page.getByLabel('Rides on / mounted to')
    await expect(carrier.locator('option', { hasText: name })).toHaveCount(0)

    // APRIL: the blade comes off the truck. Clearing the relationship is the half a naive form
    // cannot do — a form that could only ever SET a parent leaves the record claiming a plow is
    // mounted in July.
    await carrier.selectOption('')
    // And into the shop, which is the state a boolean would have lost.
    await page.getByLabel('Status').selectOption('in_repair')
    await page.getByRole('button', { name: 'Save changes' }).click()

    await expect(page).toHaveURL(/\/equipment$/)
    const updated = page.getByRole('row').filter({ hasText: name })
    await expect(updated).toContainText('In the shop')
    await expect(updated).not.toContainText('Truck 1 (F-250)')
  })

  // THIS TEST WAS THE SUITE'S ONE RECURRING FAILURE, AND THE FIX WAS NOT HERE (TURF-039, resolved).
  //
  // The diagnosis is kept because it is the reusable part. It failed ~50% of full parallel runs while
  // passing 3/3 in isolation and 103/103 under `--workers=1`. At the failure the page was the equipment
  // LIST, not the form — so the second submit had SUCCEEDED, meaning the first machine was not there to
  // collide with. The row was genuinely absent, not late.
  //
  // I first "fixed" it by raising this assertion's timeout to 20s, on a theory about the Server Action
  // round-trip. It failed again at 20s, which disproved the theory, and the change was reverted: a long
  // timeout that does not work is worse than none, because it hides how slow the suite is and encodes a
  // wrong diagnosis for whoever reads it next.
  //
  // The real cause was that the whole suite ran against the owner's live database, contending with
  // itself across two Playwright projects. The `E2E-` prefix scheme makes rows DISTINGUISHABLE, not
  // ISOLATED. Pointing the suite at `turfops_demo` via `E2E_DATABASE_URL` (playwright.config.ts) fixed
  // it outright — three consecutive 103/103 runs, no flaky marker — so the temporary `retries: 2` is
  // gone rather than left in as a permanent blind spot. If this flakes again, suspect shared state
  // before suspecting the assertion.
  test('refuses a duplicate name inline rather than crashing', async ({ page }) => {
    const name = testMachineName('duplicate')

    await page.goto('/equipment/new')
    await page.getByLabel('What the crew calls it').fill(name)
    await page.getByLabel('What kind of machine').selectOption('trimmer')
    await page.getByRole('button', { name: 'Add to the fleet' }).click()
    await expect(page).toHaveURL(/\/equipment$/)

    // The same name again, differing only in case — `equipment_name_unique_ci` is case-insensitive
    // because "52 Stander" and "52 stander" are ONE machine to the operator, and two rows would
    // split its hours across both and make the right-sizing comparison meaningless.
    await page.goto('/equipment/new')
    await page.getByLabel('What the crew calls it').fill(name.toUpperCase())
    await page.getByLabel('What kind of machine').selectOption('trimmer')
    await page.getByRole('button', { name: 'Add to the fleet' }).click()

    // Still on the form, with a readable message — not a 500 from the constraint.
    await expect(page).toHaveURL(/\/equipment\/new$/)
    // The FORM's error region by id, not `getByRole('alert')`: Next injects its own
    // `#__next-route-announcer__` with role="alert", so the role selector matches two elements and
    // fails strict mode. Worth knowing for every future form spec in this repo.
    await expect(page.locator('#equipment-form-error')).toContainText(/already on the list/i)
    // And the inline message against the field the operator has to change, which is the half a
    // form-level banner alone would miss.
    await expect(page.getByText(/A machine with that name is already on the list/i).first()).toBeVisible()
  })
})

test.describe('crew cannot reach the fleet list', () => {
  // Runs in the field-mobile project, which carries a real crew session. Crew holds neither
  // `equipment:read:list` nor `equipment:write` — both are in CREW_FORBIDDEN_PERMISSIONS, so
  // granting either throws at module load and the app will not boot. This is the consequence on the
  // route, and it is the assertion that the price column never reaches a tablet.
  test.skip(({ viewport }) => (viewport?.width ?? 0) >= 1000, 'this is the crew-device check')

  test('a crew device sees no fleet and no purchase prices', async ({ page }) => {
    await page.goto('/equipment')

    // Whether the proxy redirects to the crew home or the page renders its denied state, the one
    // thing that must be true is that NO MONEY is on the screen. `equipment:read:list` carries every
    // machine's purchase price, and that is what must never reach a tablet.
    await expect(page.locator('body')).not.toContainText('$38,900.00')

    // NOT AN ASSERTION ON THE MACHINE'S NAME, and this is a correction rather than a relaxation. The
    // original check was `body` not containing 'Truck 1 (F-250)', which was true when written and
    // became wrong when TURF-060 granted crew `equipment:read:assigned`: the crew is redirected to
    // /today, and /today's odometer prompt legitimately names the truck the crew is driving. A crew
    // that cannot see which truck it is logging mileage for cannot log mileage.
    //
    // It survived as a flake rather than a failure because the prompt only renders when today's
    // reading is absent, so the spec passed or failed depending on whether `odometer.spec.ts` had run
    // first — which is exactly the shape of assertion this project has been bitten by before: a
    // whole-body negative match asserts things the test was never about.
    //
    // So the check is scoped to the FLEET LIST itself. Absent is absent whether the route redirected
    // or rendered a denial.
    await expect(page.getByRole('heading', { name: 'Equipment', level: 1 })).toHaveCount(0)
    await expect(page.getByRole('table')).toHaveCount(0)
  })
})
