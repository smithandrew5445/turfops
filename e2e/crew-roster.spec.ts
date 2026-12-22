import postgres from 'postgres'

import { TODAY } from '../src/db/seed/data'
import { expect, test } from './fixtures'
import { E2E_PREFIX } from './test-prefix'

// THE CREW ROSTER, THROUGH THE REAL SCREEN (TURF-069): add somebody, move them, end their time.
//
// Rows are found and cleaned up by a first name no operator would type. Only office-desktop owns them
// (see the hook note in test-prefix.ts).

const FIRST = `${E2E_PREFIX}TURF069`
const MISSPELLED = `${E2E_PREFIX}TURF06`

async function removeTestPeople(): Promise<void> {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set; this spec performs real writes.')
  const sql = postgres(url, { max: 1, onnotice: () => {} })
  try {
    await sql`delete from crew_person_assignments where first_name in (${FIRST}, ${MISSPELLED})`
    // The spec presses "Yes, still right". Nothing seeded sets this column.
    await sql`update crews set roster_confirmed_on = null where name = 'Crew A'`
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
    await page.getByLabel('First name', { exact: true }).fill(FIRST)
    await page.getByLabel('How they work for you').selectOption('seasonal')
    await page.getByLabel('Crew', { exact: true }).selectOption({ label: 'Crew A' })
    await page.getByLabel('First day on this crew').fill('2026-01-05')
    await page.getByRole('button', { name: 'Add to crew' }).click()
    await expect(page.getByText('Last name is required.')).toBeVisible()
    await expect(page.getByLabel('First name', { exact: true })).toHaveValue(FIRST)
    await expect(page.getByLabel('How they work for you')).toHaveValue('seasonal')

    await page.getByLabel('Last name', { exact: true }).fill('Rider')
    await page.getByRole('button', { name: 'Add to crew' }).click()
    await expect(page.getByText(`Added ${person} to Crew A.`)).toBeVisible()
    await expect(card('Crew A')).toContainText(person)
    await expect(card('Crew A')).toContainText('Seasonal · since Jan 5, 2026')
    await expect(card('Crew A')).toContainText(/As of \w+ \d+, \d{4}/)

    await card('Crew A').getByText(`Change: ${person}`).click()
    await card('Crew A').getByLabel('New crew').selectOption({ label: 'Crew B' })
    await card('Crew A').getByLabel('First day there').fill('2026-02-02')
    await card('Crew A').getByRole('button', { name: 'Move them' }).click()
    await expect(card('Crew B')).toContainText(person)
    await expect(card('Crew A')).not.toContainText(person)
    await expect(card('Past')).toContainText('Jan 5, 2026 to Feb 1, 2026')

    await card('Crew B').getByText(`Change: ${person}`).click()
    await card('Crew B').getByLabel('Last day').fill('2026-03-06')
    await card('Crew B').getByRole('button', { name: 'End their time on this crew' }).click()
    await expect(card('Past')).toContainText('Feb 2, 2026 to Mar 6, 2026')
    await expect(card('Crew B')).not.toContainText(person)
  })

  test('offers people from before, catches a near miss, and fixes a name', async ({ page }) => {
    const person = `${FIRST} Rider`
    const card = (crew: string) => page.getByRole('region', { name: crew, exact: true })
    await page.goto('/crews')

    // The person from the test above is offered by name, with how they worked last time filled in.
    await page.getByLabel('Who').selectOption({ label: person })
    await expect(page.getByLabel('First name', { exact: true })).toHaveCount(0)
    await expect(page.getByLabel('How they work for you')).toHaveValue('seasonal')
    await page.getByLabel('Crew', { exact: true }).selectOption({ label: 'Crew A' })
    await page.getByLabel('First day on this crew').fill('2026-04-06')
    await page.getByRole('button', { name: 'Add to crew' }).click()
    await expect(page.getByText(`Added ${person} to Crew A.`)).toBeVisible()

    await page.getByLabel('First name', { exact: true }).fill(MISSPELLED)
    await page.getByLabel('Last name', { exact: true }).fill('Rider')
    await page.getByLabel('How they work for you').selectOption('employee')
    await page.getByLabel('Crew', { exact: true }).selectOption({ label: 'Crew B' })
    await page.getByLabel('First day on this crew').fill('2026-04-06')
    await page.getByRole('button', { name: 'Add to crew' }).click()
    await expect(page.locator('#add-person-error')).toContainText(`very close to ${person}`)
    await page.getByLabel('This is a different person').check()
    await page.getByRole('button', { name: 'Add to crew' }).click()
    await expect(card('Crew B')).toContainText(`${MISSPELLED} Rider`)

    await card('Crew B').getByText(`Change: ${MISSPELLED} Rider`).click()
    await card('Crew B').getByLabel('Correct last name').fill('Walker')
    await card('Crew B').getByRole('button', { name: 'Save the name' }).click()
    await expect(card('Crew B')).toContainText(`${MISSPELLED} Walker`)
  })

  test('shows who was on which truck on a day', async ({ page }) => {
    const answer = page.getByRole('region', { name: 'Look up a day' })
    const crew = (name: string) =>
      answer.getByRole('listitem').filter({ has: page.getByRole('heading', { name }) })
    await page.goto('/crews')
    await answer.getByLabel('Day', { exact: true }).fill('2026-06-05')
    await answer.getByRole('button', { name: 'Show crews and trucks' }).click()

    await expect(page).toHaveURL(/on=2026-06-05/)
    await expect(answer.getByRole('heading', { name: 'Jun 5, 2026' })).toBeInViewport()
    // The seed gives Crew A Truck 1 from April and Crew B no truck at all.
    await expect(crew('Crew A')).toContainText('Truck 1')
    await expect(crew('Crew A')).toContainText(`${FIRST} Rider`)
    await expect(crew('Crew B')).toContainText('No truck assigned')

    await page.goto('/crews?on=2026-02-30')
    await expect(answer).toContainText('That date does not exist.')
    await expect(answer.getByRole('listitem')).toHaveCount(0)
  })

  test('notes a headcount that differs from the crew list, on the visit', async ({ page }) => {
    // Crew A has exactly one person here, from the tests above. A finished stop with more than one
    // recorded therefore disagrees. Before today, so no other spec is changing it.
    const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })
    let stop: { propertyId: string; size: number } | undefined
    try {
      ;[stop] = await sql<{ propertyId: string; size: number }[]>`
        select property_id as "propertyId", crew_size as size from visits
        where assigned_crew = 'Crew A' and status = 'complete' and crew_size > 1
          and scheduled_date >= '2026-04-06' and scheduled_date < ${TODAY}
        order by scheduled_date desc limit 1`
    } finally {
      await sql.end()
    }
    expect(stop, 'the seed has a Crew A stop with more than one person').toBeDefined()
    await page.goto(`/properties/${stop!.propertyId}`)
    await expect(
      page
        .getByText(`${stop!.size} people recorded. The crew list shows 1 on Crew A that day.`)
        .first(),
    ).toBeVisible()
  })

  test('asks about an old roster until somebody says it is still right', async ({ page }) => {
    const crewA = page.getByRole('region', { name: 'Crew A', exact: true })
    await page.goto('/crews')
    // Crew A's last change above was April 6, more than a season before the seeded day.
    await expect(crewA).toContainText('Are these still the right people?')
    await crewA.getByRole('button', { name: /Yes, still right/ }).click()
    await expect(crewA).not.toContainText('Are these still the right people?')
    await expect(crewA).toContainText(/checked \w+ \d+, \d{4}/)
  })
})

test('a crew login is sent back to today’s route', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'needs the crew session')
  await page.goto('/crews')
  await expect(page).toHaveURL(/\/today/)
})
