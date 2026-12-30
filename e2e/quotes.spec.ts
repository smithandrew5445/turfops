import postgres from 'postgres'

import { expectNoAxeViolations } from './axe'
import { expect, test } from './fixtures'

// A QUOTE THROUGH THE REAL SCREENS: the owner writes it, a stranger on a phone says yes (TURF-093).

const PREFIX = `E2E-TURF093-${process.pid}`

test.describe('quotes', () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== 'office-desktop', 'office screens'))

  test.afterAll(async () => {
    const url = process.env.DATABASE_URL
    if (!url) throw new Error('DATABASE_URL is not set; this spec cleans up after a real write.')
    const sql = postgres(url, { max: 1, onnotice: () => {} })
    try {
      await sql`delete from message_deliveries where kind = 'owner_notice' and subject like ${`${PREFIX}%`}`
      await sql`delete from leads where name like ${`${PREFIX}%`}`
    } finally {
      await sql.end()
    }
  })

  test('from a price to a yes', async ({ page, browser }) => {
    const name = `${PREFIX} ${Date.now()}`
    await page.goto('/leads/new')
    await page.getByLabel('Name', { exact: true }).fill(name)
    await page.getByLabel('Phone').fill('(612) 555-0196')
    await page.getByLabel('How they heard about you').selectOption('referral')
    await page.getByRole('button', { name: 'Add lead' }).click()
    await page.getByRole('link', { name: 'Write a quote' }).click()
    await page.waitForURL('**/quote')

    const first = page.getByRole('group', { name: 'Line 1' })
    await first.getByLabel('What you’ll do').fill('Mow every week')
    await first.getByLabel('Price').fill('forty')
    await first.getByLabel('Visits a year').fill('26')
    await page.getByRole('button', { name: 'Add another line' }).click()
    const second = page.getByRole('group', { name: 'Line 2' })
    await second.getByLabel('What you’ll do').fill('Spring cleanup')
    await second.getByLabel('Price').fill('120')
    await second.getByLabel('Charged').selectOption('once')
    await expect(second.getByLabel('Visits a year')).toHaveCount(0)
    await page.getByRole('button', { name: 'Save and get a link' }).click()

    // Said beside the box, and both lines are still there.
    await expect(first.getByText('Enter a price like 45.00.')).toBeVisible()
    await expect(second.getByLabel('Charged')).toHaveValue('once')
    await expectNoAxeViolations(page, '/leads/[id]/quote')
    await first.getByLabel('Price').fill('45')
    await page.getByRole('button', { name: 'Save and get a link' }).click()
    await expect(page.getByRole('region', { name: /Quote \d+/ })).toContainText('$45.00 each visit, plus $120.00 one time')
    await expectNoAxeViolations(page, '/leads/[id], quoted')

    const url = await page.getByRole('link', { name: 'See what they see' }).getAttribute('href')
    const visitor = await browser.newContext({
      storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 }, extraHTTPHeaders: { 'x-forwarded-for': `e2e-${Date.now()}` },
    })
    const phone = await visitor.newPage()
    await phone.goto(new URL(url ?? '').pathname)
    // The whole line: the owner's own count of visits is not on it.
    await expect(phone.getByRole('listitem').first()).toHaveText('Mow every week$45.00 each visit')
    await expectNoAxeViolations(phone, '/q/[token]')
    await phone.getByLabel('Type your name to say yes').fill('Pat Example')
    await phone.getByRole('button', { name: 'Yes, let’s do it' }).click()
    await expect(phone.getByRole('status')).toContainText('You said yes')
    await expect(phone.getByRole('button')).toHaveCount(0)
    await visitor.close()

    await page.goto('/leads')
    await expect(page.getByRole('region', { name: /Call today/ }).getByRole('listitem').filter({ hasText: name })).toContainText('Said yes to your quote')
    await page.getByRole('link', { name: 'How sales are going' }).click()
    await expect(page.getByRole('listitem').filter({ hasText: name })).toContainText('Said yes')
  })
})
