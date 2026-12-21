import postgres from 'postgres'
import { expect, test } from './fixtures'

import { businessLocalDate } from '../src/lib/datetime'
import { TODAY } from '../src/db/seed/data'
import { seedId } from '../src/db/seed/ids'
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
    // BY ID, NOT BY SERVICE TYPE: the seed makes this stop a treatment in the growing season and a
    // snow push from Nov 15 (`IS_SNOW_SEASON`). The test is about the treatment presets, so the type
    // is set explicitly below and `restoreSeededVisits` puts the seeded one back.
    const [treatment] = await sql<{ id: string }[]>`
      select id from visits
      where id = ${seedId('visit', `cofield-treatment-${TODAY}`)} and status = 'scheduled'`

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
    await sql`update visits set service_type = 'treatment' where id = ${treatment.id}`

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

  test('a typed no-salt reason reaches its own column (TURF-028 (d))', async ({ page }) => {
    // THE PATH NOTHING ELSE COVERS, and `redline` was right that it was missing. The reason travels
    // draft → localStorage → payload → outbox → action → Postgres, and `visit-action-bar.tsx` puts it
    // on the wire in exactly one line. Deleting that line left all 1,848 unit tests green:
    // `completion-payload.test.ts` builds its own fixture rather than calling `buildPayload`. This is
    // the same defect shape that file already carries scar tissue for, where `crewSize` was missing
    // from this very payload builder and "the schema and the caller were each self-consistent and
    // disagreed with each other".
    //
    // WHY IT NEEDS A CREATED STOP RATHER THAN A SEEDED ONE. The reveal fires only on a MELTING preset,
    // every `TREATMENT_PRESETS` entry is `melts: false`, and every seeded snow visit is Dec–Feb — which
    // is real seasonality, not a seed gap, and seeding an August snow push to make a test pass would be
    // a domain lie on a portfolio piece. So this spec owns its stop: an `E2E-` snow visit on the seeded
    // no-salt property, created here and deleted in the `finally`.
    //
    // THE HONEST LIMITATION, stated because it bounds what this proves: for most of the year a human
    // clicking through the demo cannot reach this control. The route to reaching it in August is the
    // preset-id column (TURF-029/TURF-070), not a fake snow event.
    await withSeededDayLock(async () => {
      const sql = connect()
      const today = businessLocalDate()
      let visitId: string | undefined

      try {
        const [property] = await sql<{ id: string }[]>`
          select id from properties where is_no_salt = true and deleted_at is null limit 1`
        expect(
          property,
          'no no-salt property in the seed, so the conflict path is unreachable',
        ).toBeTruthy()

        // The crew whose session this project holds, and its id/label PAIR — `visits_crew_fk` is a
        // composite FK, so writing one without the other trips a constraint rather than saving.
        const [crew] = await sql<{ id: string; name: string }[]>`
          select id, name from crews where name = 'Crew A' limit 1`
        const [division] = await sql<{ id: string }[]>`
          select id from divisions where name = 'Snow' limit 1`

        // The seeded mow steps back to `scheduled` so it is not the current stop — the same move
        // `withTreatmentCurrent` makes, and `restoreSeededVisits` puts it back.
        await sql`update visits set status = 'scheduled'
                  where scheduled_date = ${today} and status = 'in_progress'`

        // CREATED `in_progress` WITH AN ARRIVAL, and that is not a shortcut around the route order —
        // it is the only thing that WORKS. `/today` shows whatever is in progress, else the first
        // scheduled stop in route order, and route order sorts by DIVISION first with Snow last
        // (`todays-route.ts`). A scheduled snow stop therefore sits behind every mow on the day no
        // matter what `display_sequence` says, which is correct for a real snow event (the day is
        // snow-only) and useless for borrowing one onto an August route. `in_progress` is a legal
        // state the app itself produces on Start, so this begins where a crew that had tapped Start
        // would be.
        const [created] = await sql<{ id: string }[]>`
          insert into visits (property_id, division_id, service_type, scheduled_date, status,
                              crew_id, assigned_crew, display_sequence, crew_note,
                              arrival_at, arrival_source)
          values (${property!.id}, ${division!.id}, 'snow', ${today}, 'in_progress',
                  ${crew!.id}, ${crew!.name}, 1, ${'E2E-TURF028 no-salt reason'},
                  now(), 'manual')
          returning id`
        visitId = created!.id

        await page.goto('/today')
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 })

        // NOTHING REVEALED UNTIL A MELTING PRODUCT IS TAPPED. Asserted first, because a textarea that
        // is always present would satisfy every assertion below while costing zero-friction on the
        // compliant path — which is the requirement the ticket states in those words.
        const reason = page.getByLabel(/What made it necessary/i)
        await expect(reason).toHaveCount(0)

        const sand = page.getByRole('button', { name: 'Sand or grit' })
        await expect(
          sand,
          'the snow materials presets are not on the stop, so the conflict path is unreachable',
        ).toBeVisible()
        await sand.click()
        await expect(reason, 'the compliant product revealed the reason field').toHaveCount(0)

        await page.getByRole('button', { name: 'Bulk salt' }).click()
        await expect(reason).toBeVisible()

        await reason.fill('Sheet ice on the front walk, safety call.')
        await page.getByLabel(/How much/).fill('~40 lb')
        // No Start — the stop is already in progress, which is where the materials question is asked.
        await page.getByRole('button', { name: /^Complete/ }).click()

        // THE COLUMNS, not the screen — and both of them, because the whole argument for a separate
        // column is that a long quantity must not be able to truncate the reason away.
        const id = visitId
        await expect(async () => {
          const [row] = await sql<{ materials: string | null; reason: string | null }[]>`
            select materials_used as materials, no_salt_exception_reason as reason
            from visits where id = ${id}`
          expect(row?.materials).toBe('Bulk salt · ~40 lb')
          expect(row?.reason).toBe('Sheet ice on the front walk, safety call.')
        }).toPass({ timeout: 15_000 })
      } finally {
        // HARD DELETE, not a soft one: this row was never business data, and a soft-deleted E2E visit
        // would sit in the demo's own tables forever. Ordered before the seeded-day restore so a
        // failure in either still leaves the day as the seed declares it.
        const created = visitId
        if (created !== undefined) {
          await sql`delete from visit_status_events where visit_id = ${created}`
          await sql`delete from visits where id = ${created}`
        }
        await restoreSeededVisits()
        await sql.end()
      }
    })
  })

  test('a mowing stop shows no materials control', async ({ page }) => {
    // THE GATE. Mowing is most of the book, and a field nobody fills on the busiest screen in the app
    // is worse than no field.
    //
    // THE CURRENT STOP IS MADE A MOW EXPLICITLY. It used to rely on the seeded current stop being one,
    // which stopped being true when the seed went seasonal: from Nov 15 it is a plow push, which SHOULD
    // show the control. Only the service type changes, so what is asserted is still the gate itself.
    await withSeededDayLock(async () => {
      const sql = connect()
      try {
        await sql`
          update visits set service_type = 'mowing'
          where scheduled_date = ${businessLocalDate()} and status = 'in_progress'`
        await page.goto('/today')
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 })

        await expect(page.getByRole('heading', { name: /What did you (spread|apply)/ })).toHaveCount(0)
        await expect(page.getByRole('button', { name: 'Bulk salt' })).toHaveCount(0)
        await expect(page.getByRole('button', { name: 'Grub control' })).toHaveCount(0)
      } finally {
        await restoreSeededVisits()
        await sql.end()
      }
    })
  })
})
