import postgres from 'postgres'

import { TODAY } from '../src/db/seed/data'
import { expect, test } from './fixtures'
import { restoreSeededVisits } from './restore-visits'
import { usesSeededDay } from './seeded-day-lock'

// "WHO WAS HERE?" ON THE CREW'S STOP SCREEN (TURF-069): typed once, carried to the next stop, cleared
// for good when the crew clears it, and shown to the office.

const NAMES = 'Testy, Sample'

async function readVisit(id: string) {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set; this spec performs real writes.')
  const sql = postgres(url, { max: 1, onnotice: () => {} })
  try {
    const [row] = await sql<{ status: string; names: string | null; propertyId: string }[]>`
      select status, who_was_here as names, property_id as "propertyId" from visits where id = ${id}`
    return row
  } finally {
    await sql.end()
  }
}

test.describe('who was here', () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) >= 1000, 'needs the crew session')
  usesSeededDay(test)

  test.afterEach(async ({ page }) => {
    await page.evaluate(() => window.localStorage.clear()).catch(() => {})
    await restoreSeededVisits()
  })

  test('carries to the next stop, stays cleared, and reaches the office', async ({
    page,
    browser,
  }) => {
    test.setTimeout(90_000)
    const bar = page.getByTestId('visit-action-bar')
    const box = page.getByLabel(/who was here/i)

    async function currentVisitId(): Promise<string> {
      await expect
        .poll(() => bar.getAttribute('data-visit-id'), { timeout: 15_000 })
        .not.toBeNull()
      return (await bar.getAttribute('data-visit-id'))!
    }

    async function finishStop(id: string): Promise<void> {
      const start = page.getByRole('button', { name: /^Start$/ })
      if (await start.isVisible().catch(() => false)) {
        await start.click()
        await expect
          .poll(async () => (await readVisit(id))?.status, { timeout: 20_000 })
          .toBe('in_progress')
        await page.reload()
      }
      await page.getByRole('button', { name: /^Complete$/ }).click()
      await expect
        .poll(async () => (await readVisit(id))?.status, { timeout: 25_000 })
        .toBe('complete')
      await page.goto('/today')
    }

    await page.goto('/today')
    const first = await currentVisitId()
    await expect(box).toHaveValue('')
    await box.fill(NAMES)
    await page.reload()
    await expect(box).toHaveValue(NAMES)
    await finishStop(first)
    expect((await readVisit(first))?.names).toBe(NAMES)

    // The next stop starts with those names, and sends them without being touched.
    const second = await currentVisitId()
    expect(second).not.toBe(first)
    await expect(box).toHaveValue(NAMES)
    await expect(page.getByText(/Copied from your last stop/)).toBeVisible()
    await box.fill('')
    await page.reload()
    await expect(box).toHaveValue('')
    await finishStop(second)
    expect((await readVisit(second))?.names).toBeNull()

    const office = await browser.newContext({ storageState: '.auth/office.json' })
    try {
      const officePage = await office.newPage()
      await officePage.goto(`/properties/${(await readVisit(first))!.propertyId}`)
      await expect(officePage.getByText(`Who was here: ${NAMES}`)).toBeVisible()
      await officePage.goto(`/crews?on=${TODAY}`)
      await expect(officePage.getByRole('region', { name: 'Look up a day' })).toContainText(NAMES)
    } finally {
      await office.close()
    }
  })

  test('sends the carried names when the crew just taps through', async ({ page }) => {
    test.setTimeout(60_000)
    await page.goto('/today')
    const box = page.getByLabel(/who was here/i)
    await expect(box).toBeVisible()
    // Hydrated before typing: the bar carries its id only once the client has taken over.
    await expect
      .poll(() => page.getByTestId('visit-action-bar').getAttribute('data-visit-id'))
      .not.toBeNull()
    await box.fill(NAMES)
    for (let stop = 0; stop < 2; stop += 1) {
      const id = (await page.getByTestId('visit-action-bar').getAttribute('data-visit-id'))!
      const start = page.getByRole('button', { name: /^Start$/ })
      if (await start.isVisible().catch(() => false)) {
        await start.click()
        await expect
          .poll(async () => (await readVisit(id))?.status, { timeout: 20_000 })
          .toBe('in_progress')
        await page.reload()
      }
      await page.getByRole('button', { name: /^Complete$/ }).click()
      await expect
        .poll(async () => (await readVisit(id))?.status, { timeout: 25_000 })
        .toBe('complete')
      expect((await readVisit(id))?.names).toBe(NAMES)
      await page.goto('/today')
      await expect
        .poll(() => page.getByTestId('visit-action-bar').getAttribute('data-visit-id'))
        .not.toBeNull()
    }
  })
})
