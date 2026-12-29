import postgres from 'postgres'

import { expectNoAxeViolations } from './axe'
import { expect, test } from './fixtures'

// A LEAD FROM FIRST CALL TO CUSTOMER, THROUGH THE REAL FORMS (TURF-089).
//
// It writes, so every name it creates carries a prefix and the cleanup deletes by that prefix only. It
// never edits a seeded lead.

// With the process id, because every worker cleans up when it finishes, and a shared prefix would delete
// rows another worker is still using.
const PREFIX = `E2E-TURF089-${process.pid}`

test.describe('leads', () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== 'office-desktop', 'office screens'))

  test.afterAll(async () => {
    const url = process.env.DATABASE_URL
    if (!url) throw new Error('DATABASE_URL is not set; the leads spec cleans up after a real write.')
    const sql = postgres(url, { max: 1, onnotice: () => {} })
    try {
      const mine = `${PREFIX}%`
      await sql`delete from leads where name like ${mine}`
      await sql`delete from properties where customer_id in (select id from customers where name like ${mine})`
      await sql`delete from customers where name like ${mine}`
    } finally {
      await sql.end()
    }
  })

  test('opens on who to call today', async ({ page }) => {
    await page.goto('/leads')
    const due = page.getByRole('region', { name: /Call today/ })
    await expect(due).toContainText('Denise Okafor')
    await expect(due).toContainText('2 days late')
    await expect(due).not.toContainText('Alderbrook Townhomes')
    await expectNoAxeViolations(page, '/leads')
  })

  test('goes from a first call to a customer with a property', async ({ page }) => {
    const name = `${PREFIX} ${Date.now()}`
    await page.goto('/leads')
    await page.getByRole('link', { name: 'Add lead' }).click()
    await page.waitForURL('**/leads/new')

    // Nothing to reach them by: said beside the field, and what was typed is kept.
    await page.getByLabel('Name', { exact: true }).fill(name)
    await page.getByLabel('How they heard about you').selectOption('referral')
    await page.getByRole('button', { name: 'Add lead' }).click()
    await expect(page.getByText('Add a phone number or an email')).toBeVisible()
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue(name)
    await expect(page.getByLabel('How they heard about you')).toHaveValue('referral')
    await expectNoAxeViolations(page, '/leads/new')

    await page.getByLabel('Phone').fill('(612) 555-0199')
    await page.getByRole('button', { name: 'Add lead' }).click()
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()

    await page.getByLabel('What happened?').fill('Called back, wants a price.')
    await page.getByLabel('Where it stands').selectOption('contacted')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByRole('listitem').filter({ hasText: 'Called back, wants a price.' })).toContainText('Moved to contacted')
    await expect(page.getByLabel('What happened?')).toHaveValue('')
    await expect(page.getByLabel('Where it stands')).toHaveValue('contacted')
    await expectNoAxeViolations(page, 'a lead')

    await page.getByRole('link', { name: 'They said yes' }).click()
    await page.getByLabel('Street address').fill('14 Test Orchard Way')
    await page.getByLabel('City').fill('Larkhaven')
    await page.getByLabel('State').fill('MN')
    await page.getByLabel('ZIP').fill('55369')
    await expectNoAxeViolations(page, 'winning a lead')
    await page.getByRole('button', { name: 'Add customer and property' }).click()

    await page.waitForURL(/\/properties\/[0-9a-f-]{36}$/)
    await expect(page.getByRole('heading', { level: 1, name: '14 Test Orchard Way' })).toBeVisible()
    await expect(page.getByRole('link', { name })).toBeVisible()
  })

  test('a lost lead keeps its reason and can be reopened', async ({ page }) => {
    const name = `${PREFIX} lost ${Date.now()}`
    await page.goto('/leads/new')
    await page.getByLabel('Name', { exact: true }).fill(name)
    await page.getByLabel('Phone').fill('(612) 555-0198')
    await page.getByLabel('How they heard about you').selectOption('flyer')
    await page.getByRole('button', { name: 'Add lead' }).click()

    await page.getByText('It didn’t work out').click()
    await page.getByLabel('Why didn’t it work out?').selectOption('price')
    await page.getByRole('button', { name: 'Mark as lost' }).click()
    await expect(page.getByRole('region', { name: 'Outcome' })).toContainText('Price was too high')

    await page.getByRole('button', { name: 'Reopen lead' }).click()
    await expect(page.getByRole('heading', { name: 'After you talk to them' })).toBeVisible()
  })
})
