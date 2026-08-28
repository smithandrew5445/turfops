import postgres from 'postgres'
import { expect, test } from './fixtures'

import { businessLocalDate } from '../src/lib/datetime'
import { restoreSeededVisits } from './restore-visits'
import { withSeededDayLock } from './seeded-day-lock'

// RECORDING WHAT THE CREW SPREAD, END TO END (TURF-028's capture).
//
// THE DEFECT. `visits.materials_used` had one writer, the `completeVisit` action, and the field UI
// never sent it — `buildPayload` carried arrival, departure, hours and the note. The seeded materials
// lines came from the seed. **A crew could not record that they salted**, and on a snow push or a
// treatment that is roughly a fifth to a third of the invoice, because materials bill separately.
//
// WHAT ONLY AN E2E CAN SEE HERE. `materials.test.ts` proves the composition and the no-salt predicate
// with no browser, and `completion-payload.test.ts` proves the composed string parses against the
// schema the action uses. Three things neither can reach:
//
//   1. THE CONTROL BEING MOUNTED ON A REAL STOP. A component nobody renders has shipped on this
//      project repeatedly — most recently the odometer gap panel, whose action carried a comment about
//      "the fleet list where the gap report lives" while nothing rendered it. And this feature has a
//      sharper version of that trap: it renders only on a service type that consumes materials, and
//      every seeded snow visit is Dec–Feb, so for most of the year it appeared NOWHERE.
//   2. THE VALUE REACHING THE COLUMN. The path is draft → localStorage → payload → outbox → action →
//      Postgres. Every link is tested in isolation and none of those tests would notice a missing key.
//   3. THE GATE. A mowing stop must not show it. That is a per-stop decision made on the page, and
//      only a rendered route can tell you it was made correctly.
//
// MUTATES THE SEEDED DAY, so it takes the cross-file lock and restores what it changed.

function connect() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set; the materials spec reads seeded rows.')
  return postgres(url, { max: 1, onnotice: () => {} })
}

/**
 * Make the seeded TREATMENT stop the crew's current one, and give it back afterwards.
 *
 * WHY THIS IS NEEDED AND WHY IT IS NOT CHEATING. `/today` shows one stop: whatever is `in_progress`,
 * else the first `scheduled`. The seed deliberately has a mow in progress — the office "who is on
 * site" view needs a live row — so the treatment sits behind it in the route, which is realistic and
 * is exactly how a crew would reach it.
 *
 * So this reorders rather than rewrites: the mow goes back to `scheduled` (legal, and it needs no
 * costing fields, unlike a completion) and the treatment gets a `display_sequence` putting it first.
 * Both are states the app itself can produce — the second one through TURF-068's reorder control.
 * Nothing here invents data the domain would not.
 */
async function withTreatmentCurrent<T>(body: (visitId: string) => Promise<T>): Promise<T> {
  const sql = connect()
  const today = businessLocalDate()
  try {
    const [mow] = await sql<{ id: string }[]>`
      select id from visits where scheduled_date = ${today} and status = 'in_progress' limit 1`
    const [treatment] = await sql<{ id: string }[]>`
      select id from visits
      where scheduled_date = ${today} and service_type = 'treatment' and status = 'scheduled'
      limit 1`

    if (treatment === undefined) {
      // RESTORE BEFORE THROWING, and this is scar tissue rather than caution. The first version threw
      // here without cleaning up, so a run that failed for any reason left the treatment `complete` —
      // and every SUBSEQUENT run then hit this same branch and threw again, permanently. One failure
      // became a wedged spec file that could only be unstuck by hand, and the message blamed the seed.
      //
      // A guard that leaves the world worse when it fires is worse than no guard.
      await restoreSeededVisits()
      throw new Error(
        'no scheduled treatment on today’s route — the seed must carry one, or this feature is invisible',
      )
    }

    if (mow !== undefined) await sql`update visits set status = 'scheduled' where id = ${mow.id}`
    await sql`update visits set display_sequence = 10 where id = ${treatment.id}`

    try {
      return await body(treatment.id)
    } finally {
      // `restoreSeededVisits` RATHER THAN UNDOING THE TWO WRITES BY HAND, and the first version of
      // this file got it wrong in a way worth recording: it reset `status` and `materials_used` on the
      // treatment, which looks complete and is not — the test COMPLETES that visit, so it also writes
      // `arrival_at`, `departure_at`, `labor_hours`, `crew_size` and `completed_at`. The next test in
      // the file then found no `scheduled` treatment and failed with "the seed must carry one", which
      // reads like a seed defect rather than a cleanup one.
      //
      // The shared helper restores every seeded column on today's route from `data.ts` itself, so it
      // cannot fall behind the payload the way a hand-written list does. `display_sequence` is NOT one
      // of its columns — it is dispatch state, not visit state — so that one is still cleared here.
      await sql`update visits set display_sequence = null where id = ${treatment.id}`
      await restoreSeededVisits()
    }
  } finally {
    await sql.end()
  }
}

test.describe('recording materials on the crew screen', () => {
  // SERIAL plus the lock, for the reason `route-order.spec.ts` records: the lock excludes other FILES
  // and cannot order two tests in this one, both of which reorder the same day.
  test.describe.configure({ mode: 'serial' })

  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) >= 1000,
    'this is the crew device — the office project has no crew session',
  )

  test('the seeded day carries a materials-consuming stop at all', async () => {
    // THE GUARD ON THE WHOLE FEATURE, and it is the assertion this project most needed. Every seeded
    // snow visit is Dec–Feb, so before a treatment was seeded onto today the control rendered nowhere
    // a human clicking through would ever see it — correct, tested, and invisible, which has happened
    // four times here (the service hold, the access-code flag, the odometer prompt, the gap report).
    //
    // It asserts the SEED, not the UI, deliberately: if a future cadence change drops the treatment
    // from today's route this fails by name instead of the two tests below going quietly vacuous.
    const sql = connect()
    try {
      const rows = await sql<{ count: string }[]>`
        select count(*)::text as count from visits
        where scheduled_date = ${businessLocalDate()}
          and service_type in ('snow', 'treatment')
          and deleted_at is null and status <> 'canceled'`
      expect(
        Number(rows[0]?.count ?? 0),
        'today’s route has no snow or treatment stop, so the materials capture is unreachable by clicking',
      ).toBeGreaterThan(0)
    } finally {
      await sql.end()
    }
  })

  test('a tapped product and a typed amount reach the visit row', async ({ page }) => {
    await withSeededDayLock(async () => {
      await withTreatmentCurrent(async (visitId) => {
        await page.goto('/today')
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 })

        const grub = page.getByRole('button', { name: 'Grub control' })
        await expect(
          grub,
          'the materials control is not on the treatment stop, so the crew cannot record what went down',
        ).toBeVisible()

        await grub.click()
        // `aria-pressed`, not a colour: the chosen state has to be audible as well as visible.
        await expect(grub).toHaveAttribute('aria-pressed', 'true')

        await page.getByLabel(/How much/).fill('2 bags Merit 0.2G')
        await page.getByRole('button', { name: /^Start/ }).click()
        await page.getByRole('button', { name: /^Complete/ }).click()

        // THE COLUMN, not the screen. A component that reordered its own state without persisting
        // would satisfy every visible assertion above.
        const sql = connect()
        try {
          await expect(async () => {
            const [row] = await sql<{ materials: string | null }[]>`
              select materials_used as materials from visits where id = ${visitId}`
            expect(row?.materials).toBe('Grub control · 2 bags Merit 0.2G')
          }).toPass({ timeout: 15_000 })
        } finally {
          await sql.end()
        }
      })
    })
  })

  test('states the no-salt restriction and what the property accepts instead', async ({ page }) => {
    await withSeededDayLock(async () => {
      await withTreatmentCurrent(async () => {
        await page.goto('/today')
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 })

        // The seeded treatment is on the no-salt property, whose alternative is
        // `customer_supplies_own`. Both halves are asserted: the prohibition, and the ALTERNATIVE —
        // "no salt here" is a scolding, and naming what to reach for instead is the thing that
        // changes what happens next (TURF-028 (a)'s whole argument).
        await expect(page.getByText(/No salt on this property/i)).toBeVisible()
        await expect(page.getByText(/product the customer leaves on site/i)).toBeVisible()
      })
    })
  })

  test('a mowing stop shows no materials control', async ({ page }) => {
    // THE GATE. Mowing is most of the book, and a field nobody fills on the busiest screen in the app
    // is worse than no field. The seeded current stop is a mow, so this needs no setup — which is
    // also what makes it a real check rather than one arranged to pass.
    await page.goto('/today')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 })

    await expect(page.getByRole('heading', { name: /What did you (spread|apply)/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Bulk salt' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Grub control' })).toHaveCount(0)
  })
})
