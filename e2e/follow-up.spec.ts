import postgres from 'postgres'

import { expectNoAxeViolations } from './axe'
import { expect, test } from './fixtures'

// THE QUOTE FORM, INVOICES AND MESSAGE WORDING THROUGH THE REAL SCREENS (TURF-090, TURF-091).
// Everything it writes carries the prefix, and cleanup deletes by that alone.

// With the process id, because every worker cleans up when it finishes, and a shared prefix would delete
// rows another worker is still using.
const PREFIX = `E2E-TURF090-${process.pid}`

test.describe('automatic follow-up', () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== 'office-desktop', 'office screens'))

  test.afterAll(async () => {
    const url = process.env.DATABASE_URL
    if (!url) throw new Error('DATABASE_URL is not set; this spec cleans up after a real write.')
    const sql = postgres(url, { max: 1, onnotice: () => {} })
    try {
      await sql`delete from leads where name like ${`${PREFIX}%`}`
      await sql`delete from invoices where number like ${`${PREFIX}%`}`
      await sql`delete from message_templates where kind = 'quote_reminder_2' and subject like ${`${PREFIX}%`}`
    } finally {
      await sql.end()
    }
  })

  test('a stranger asks for a quote and becomes a lead to call today', async ({ page, browser }) => {
    const name = `${PREFIX} ${Date.now()}`
    const visitor = await browser.newContext({ storageState: { cookies: [], origins: [] },
      // Its own address, so repeated runs do not add up to the form's limit.
      extraHTTPHeaders: { 'x-forwarded-for': `e2e-${Date.now()}` },
    })
    const form = await visitor.newPage()
    await form.goto('/quote?from=facebook')
    await expect(form.getByLabel('How did you hear about us?')).toHaveCount(0)
    await form.getByLabel('Your name').fill(name)
    await form.getByLabel('What do you need done?').fill('Mow every week')
    await form.getByRole('button', { name: 'Ask for a quote' }).click()
    await expect(form.getByText('Add a phone number or an email')).toBeVisible()
    await expectNoAxeViolations(form, '/quote')
    await form.getByLabel('Phone').fill('(612) 555-0197')
    await form.getByRole('button', { name: 'Ask for a quote' }).click()
    await expect(form.getByRole('status')).toContainText('We have your request')

    await form.goto('/stop')
    await form.getByRole('button', { name: 'Stop these emails' }).click()
    await expect(form.getByText('This link isn’t complete')).toBeVisible()
    await expectNoAxeViolations(form, '/stop')
    await visitor.close()

    await page.goto('/leads')
    const lead = page.getByRole('region', { name: /Call today/ }).getByRole('listitem').filter({ hasText: name })
    await expect(lead).toContainText('Social media')
  })

  test('an invoice is added, chased and marked paid', async ({ page }) => {
    const number = `${PREFIX}-${Date.now()}`
    await page.goto('/invoices/new')
    await page.getByLabel('Customer').selectOption({ label: 'Marge Hollen' })
    await page.getByLabel('Invoice number').fill(number)
    await page.getByLabel('Amount').fill('ninety')
    await page.getByRole('button', { name: 'Add invoice' }).click()
    await expect(page.getByText('Enter an amount like 240.00.')).toBeVisible()
    await page.getByLabel('Amount').fill('90')
    await page.getByRole('button', { name: 'Add invoice' }).click()
    await page.waitForURL('**/invoices')

    const row = page.getByRole('listitem').filter({ hasText: number })
    await expect(row).toContainText('$90.00')
    await row.getByRole('button', { name: /Stop reminders/ }).click()
    await expect(row).toContainText('Reminders stopped')
    await row.getByRole('button', { name: /Mark paid/ }).click()
    await expect(page.getByRole('region', { name: /Recently paid/ })).toContainText(number)
  })

  test('the owner changes the wording and puts it back', async ({ page }) => {
    await page.goto('/settings')
    await page.getByRole('link', { name: /Last quote reminder/ }).click()
    await page.getByLabel('Subject').fill(`${PREFIX} hello [frist name]`)
    await page.getByRole('button', { name: 'Save message' }).click()
    await expect(page.getByText('We don’t know what to put in [frist name]')).toBeVisible()
    await page.getByLabel('Subject').fill(`${PREFIX} hello [first name]`)
    await page.getByRole('button', { name: 'Save message' }).click()
    await page.waitForURL('**/settings')

    await page.goto('/settings/messages/quote_reminder_2')
    await expect(page.getByText(`${PREFIX} hello Denise`)).toBeVisible()
    await page.getByRole('button', { name: 'Go back to the original wording' }).click()
    await expect(page.getByLabel('Subject')).toHaveValue('Should we keep your spot?')
  })
})
