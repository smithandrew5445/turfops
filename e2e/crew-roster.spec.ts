import postgres from 'postgres'

import { expect, test } from './fixtures'
import { E2E_PREFIX } from './test-prefix'

// THE CREW ROSTER, THROUGH THE REAL SCREEN (TURF-069): add somebody, move them, end their time.
//
// Rows are found and cleaned up by a first name no operator would type. Only office-desktop owns them
// (see the hook note in test-prefix.ts).

const FIRST = `${E2E_PREFIX}TURF069`

async function removeTestPeople(): Promise<void> {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set; this spec performs real writes.')
  const sql = postgres(url, { max: 1, onnotice: () => {} })
  try {
    await sql`delete from crew_person_assignments where first_name = ${FIRST}`
  } finally {
    await sql.end()
  }
}

test.describe('the office crew roster', () => {
  test.describe.configure({ mode: 'serial' })
  test.skip(({ viewport }) => (viewport?.width ?? 0) < 1000, 'office-only screen')

  test.beforeAll(async ({}, info) => {
    if (info.project.name === 'office-desktop') await removeTestPeople()
  })
  test.afterAll(async ({}, info) => {
    if (info.project.name === 'office-desktop') await removeTestPeople()
  })

  test('adds somebody, moves them, then ends their time', async ({ page }) => {
    const person = `${FIRST} Rider`
    const card = (crew: string) => page.getByRole('region', { name: crew, exact: true })

    await page.goto('/board')
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Crews' }).click()
    await expect(page.getByRole('heading', { name: 'Crews', level: 1 })).toBeVisible()

    // A failed submit keeps what was typed, including the dropdowns.
    await page.getByLabel('First name').fill(FIRST)
    await page.getByLabel('How they work for you').selectOption('seasonal')
    await page.getByLabel('Crew', { exact: true }).selectOption({ label: 'Crew A' })
    await page.getByLabel('First day on this crew').fill('2026-01-05')
    await page.getByRole('button', { name: 'Add to crew' }).click()
    await expect(page.getByText('Last name is required.')).toBeVisible()
    await expect(page.getByLabel('First name')).toHaveValue(FIRST)
    await expect(page.getByLabel('How they work for you')).toHaveValue('seasonal')

    await page.getByLabel('Last name').fill('Rider')
    await page.getByRole('button', { name: 'Add to crew' }).click()
    await expect(page.getByText(`Added ${person} to Crew A.`)).toBeVisible()
    await expect(card('Crew A')).toContainText(person)
    await expect(card('Crew A')).toContainText('Seasonal · since Jan 5, 2026')
    await expect(card('Crew A')).toContainText(/As of \w+ \d+, \d{4}/)

    await card('Crew A').getByText(`Move or end: ${person}`).click()
    await card('Crew A').getByLabel('New crew').selectOption({ label: 'Crew B' })
    await card('Crew A').getByLabel('First day there').fill('2026-02-02')
    await card('Crew A').getByRole('button', { name: 'Move them' }).click()
    await expect(card('Crew B')).toContainText(person)
    await expect(card('Crew A')).not.toContainText(person)
    await expect(card('Past')).toContainText('Jan 5, 2026 to Feb 1, 2026')

    await card('Crew B').getByText(`Move or end: ${person}`).click()
    await card('Crew B').getByLabel('Last day').fill('2026-03-06')
    await card('Crew B').getByRole('button', { name: 'End their time on this crew' }).click()
    await expect(card('Past')).toContainText('Feb 2, 2026 to Mar 6, 2026')
    await expect(card('Crew B')).not.toContainText(person)
  })
})

test('a crew login is sent back to today’s route', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'needs the crew session')
  await page.goto('/crews')
  await expect(page).toHaveURL(/\/today/)
})
