import { readFile } from 'node:fs/promises'

import postgres from 'postgres'

import { expectNoAxeViolations } from './axe'
import { expect, test } from './fixtures'

// CONNECTING QUICKBOOKS THROUGH THE REAL SCREEN (TURF-092). The conversation itself is covered in
// integration/quickbooks.test.ts, which plays the Web Connector's part.

test.describe('QuickBooks', () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== 'office-desktop', 'office screens'))

  test.afterAll(async () => {
    const url = process.env.DATABASE_URL
    if (!url) throw new Error('DATABASE_URL is not set; this spec cleans up after a real write.')
    const sql = postgres(url, { max: 1, onnotice: () => {} })
    try {
      await sql`delete from quickbooks_connection`
    } finally {
      await sql.end()
    }
  })

  test('the owner connects, gets the file, and disconnects', async ({ page, request }) => {
    await page.goto('/invoices')
    await page.getByRole('link', { name: 'Connect QuickBooks' }).click()
    await page.waitForURL('**/settings/quickbooks')
    await expect(page.getByText('Make a password first')).toBeVisible()
    await page.getByRole('button', { name: 'Make a password' }).click()

    const password = page.getByText(/^[a-z2-9]{5}(-[a-z2-9]{5}){3}$/)
    await expect(password).toBeVisible()
    await expect(page.getByText('Waiting to hear from QuickBooks')).toBeVisible()
    await expectNoAxeViolations(page, '/settings/quickbooks, connecting')

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: 'Download the connection file' }).click(),
    ])
    expect(download.suggestedFilename()).toBe('quickbooks-connection.qwc')
    const file = await readFile(await download.path(), 'utf8')
    expect(file).toContain('/api/quickbooks</AppURL>')

    // The page's password opens the real endpoint, which the proxy lets through with no session.
    const secret = await password.textContent()
    const signIn = await request.post('/api/quickbooks', {
      headers: { 'Content-Type': 'text/xml', cookie: '' },
      data: `<Envelope><Body><authenticate><strUserName>quickbooks</strUserName><strPassword>${secret}</strPassword></authenticate></Body></Envelope>`,
      maxRedirects: 0,
    })
    expect(await signIn.text()).toMatch(/<string>[0-9a-f-]{36}<\/string><string><\/string>/)

    await page.getByRole('button', { name: 'Disconnect QuickBooks' }).click()
    await expect(page.getByText('Make a password first')).toBeVisible()
  })
})
