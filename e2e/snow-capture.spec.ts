import postgres from 'postgres'

import { expect, test } from './fixtures'

import { businessLocalDate } from '../src/lib/datetime'
import { TODAY } from '../src/db/seed/data'
import { seedId } from '../src/db/seed/ids'
import { restoreSeededVisits } from './restore-visits'
import { withSeededDayLock } from './seeded-day-lock'

// A PLOW DRIVER RECORDS HOW DEEP, END TO END (TURF-014).
//
// `accumulation_inches` existed and `completeVisit` accepted it; nothing on the crew screen wrote it.
// Unit tests prove the presets parse against the action's schema. Only a rendered route proves the
// control is MOUNTED on a snow stop, ABSENT from a non-snow one, and that the tap reaches the column.
//
// EVERY SEEDED SNOW VISIT IS DEC-MAR, so on most days there is no snow stop to click. This borrows
// today's seeded treatment stop as a snow stop for the duration of the test. That is a state the app
// can produce (the office books service type per visit), and `restoreSeededVisits` puts the service
// type back along with everything the completion wrote.
//
// MUTATES THE SEEDED DAY, so it takes the cross-file lock and restores what it changed.

function connect() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set; the snow capture spec reads seeded rows.')
  return postgres(url, { max: 1, onnotice: () => {} })
}

/**
 * Today's seeded scheduled stop on the no-salt property, made current and given the service type the
 * test is about: `snow` when `asSnow`, `treatment` otherwise.
 *
 * FOUND BY ID AND TYPED EXPLICITLY, so the spec holds in both seasons. The seed makes this stop a
 * treatment in the growing season and a snow push in winter (`IS_SNOW_SEASON`); selecting it by
 * `service_type = 'treatment'` found nothing from Nov 15 on. `restoreSeededVisits` puts the seeded
 * service type back afterwards.
 */
async function withBorrowedStop<T>(
  asSnow: boolean,
  body: (visitId: string) => Promise<T>,
): Promise<T> {
  const sql = connect()
  const today = businessLocalDate()
  const borrowedId = seedId('visit', `cofield-treatment-${TODAY}`)
  try {
    const [stop] = await sql<{ id: string }[]>`
      select id from visits where id = ${borrowedId} and status = 'scheduled'`
    if (stop === undefined) {
      // Restore before throwing: a guard that leaves the day mutated wedges every later run.
      await restoreSeededVisits()
      throw new Error('the seeded scheduled stop on the no-salt property is missing — re-seed')
    }
    await sql`update visits set status = 'scheduled' where scheduled_date = ${today} and status = 'in_progress'`
    await sql`update visits set display_sequence = 10 where id = ${stop.id}`
    await sql`update visits set service_type = ${asSnow ? 'snow' : 'treatment'} where id = ${stop.id}`
    try {
      return await body(stop.id)
    } finally {
      await sql`update visits set display_sequence = null where id = ${stop.id}`
      await restoreSeededVisits()
    }
  } finally {
    await sql.end()
  }
}

test.describe('recording accumulation on the crew screen', () => {
  test.describe.configure({ mode: 'serial' })

  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) >= 1000,
    'this is the crew device — the office project has no crew session',
  )

  test('a tapped depth reaches the visit row, with both liability timestamps', async ({ page }) => {
    await withSeededDayLock(async () => {
      await withBorrowedStop(true, async (visitId) => {
        await page.goto('/today')
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 })

        // Snow presets, not the mowing ones.
        await expect(page.getByRole('button', { name: 'Nowhere to pile' })).toBeVisible()
        await expect(page.getByRole('button', { name: 'Extra trimming' })).toHaveCount(0)

        const threeInches = page.getByRole('button', { name: '3″', exact: true })
        await expect(threeInches, 'the depth control is not on the snow stop').toBeVisible()
        await threeInches.click()
        await expect(threeInches).toHaveAttribute('aria-pressed', 'true')

        await page.getByRole('button', { name: /^Start/ }).click()
        await page.getByRole('button', { name: /^Complete/ }).click()

        const sql = connect()
        try {
          await expect(async () => {
            const [row] = await sql<
              { inches: string | null; arrival: Date | null; departure: Date | null }[]
            >`
              select accumulation_inches::text as inches, arrival_at as arrival,
                     departure_at as departure
              from visits where id = ${visitId}`
            expect(row?.inches).toBe('3.0')
            // TURF-014's AC: a snow completion carries both timestamps. Already true of every
            // completion; asserted here so a future change cannot quietly drop it on snow.
            expect(row?.arrival).not.toBeNull()
            expect(row?.departure).not.toBeNull()
          }).toPass({ timeout: 15_000 })
        } finally {
          await sql.end()
        }
      })
    })
  })

  test('a non-snow stop shows no depth control', async ({ page }) => {
    await withSeededDayLock(async () => {
      await withBorrowedStop(false, async () => {
        await page.goto('/today')
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 })
        await expect(page.getByRole('heading', { name: 'Inches this push' })).toHaveCount(0)
      })
    })
  })
})
