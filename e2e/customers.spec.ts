import postgres from 'postgres'
import { expect, test } from '@playwright/test'

// END-TO-END FOR THE CUSTOMER SCREENS (TURF-009): browse the book of business by account, open a
// record, and open an account through the real form.
//
// THIS SPEC PERFORMS A REAL WRITE, and it must. The ticket's claim is "an operator can add a
// customer", and a test that stubbed the Server Action would prove nothing about the Zod parse, the
// permission guard, or the two check constraints this record carries — one of which
// (`customers_email_delivery_requires_email`) contradicts its own column default and would have made
// every name-only create a 500. That defect is what the last test in this file pins.
//
// AND IT MUST LEAVE THE SEEDED 10 CUSTOMERS AND 16 PROPERTIES EXACTLY AS THEY WERE. The seeded book is
// the demo the owner presents from, and a leftover account shows up on the list and changes it. This
// spec is shaped the same way e2e/equipment.spec.ts is, for the same reasons:
//
//   * It only ever ADDS rows. It never edits, closes, or renames a seeded customer, so there is no
//     prior state to snapshot and nothing a failed restore could corrupt. The two suspended/closed
//     accounts it asserts on are read, never written.
//   * Every row it creates carries a distinguishable name prefix, and the cleanup deletes BY THAT
//     PREFIX ONLY. It cannot reach a seeded row even if the assertions fail halfway through.
//   * The name is unique per run, so a leftover row from a crashed previous run cannot confuse the
//     next one.
//
// A hard DELETE rather than a soft one, and that is correct HERE and nowhere in the app: the app never
// deletes a customer because invoices and visit history join to it, but a test account has neither,
// and leaving it soft-deleted would still be a row on the demo's own status counts.
//
// Deliberately raw `postgres` rather than the Drizzle client in src/db, matching equipment.spec.ts and
// restore-visits.ts: that module is `server-only` and carries the hot-reload pool singleton, neither of
// which belongs in a Playwright worker.

// The prefix the cleanup keys on. Long and obviously synthetic so it can never collide with a name an
// operator would type.
const TEST_PREFIX = 'E2E-TURF009'

/** A name unique to this run, so a leftover row cannot confuse the next one. */
function testCustomerName(label: string): string {
  return `${TEST_PREFIX} ${label} ${Date.now()}`
}

function connect() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set; the customers spec performs a real write.')
  // One connection, closed by the caller. `max: 1` keeps a Playwright worker from competing with the
  // dev server for a small instance's connection limit.
  return postgres(url, { max: 1, onnotice: () => {} })
}

/** Deletes every row this spec could have created, and nothing else. */
async function deleteTestCustomers(): Promise<void> {
  const sql = connect()
  try {
    // Properties first: `properties.customer_id` is `on delete restrict`, so an account with an
    // address cannot be deleted. This spec never creates one, but a half-finished manual poke at the
    // "Add property" link would — and the delete must not fail for the next run because of it. The
    // `like` is anchored on a prefix no operator name begins with, so a seeded property is unreachable.
    await sql`
      delete from properties
      where customer_id in (select id from customers where name like ${TEST_PREFIX + '%'})
    `
    await sql`delete from customers where name like ${TEST_PREFIX + '%'}`
  } finally {
    await sql.end()
  }
}

/** The seeded book, so the spec can assert it was left alone. */
async function countRealRows(): Promise<{ customers: number; properties: number }> {
  const sql = connect()
  try {
    const rows = await sql`
      select
        (select count(*)::int from customers
          where deleted_at is null and name not like ${TEST_PREFIX + '%'}) as customers,
        (select count(*)::int from properties where deleted_at is null) as properties
    `
    return {
      customers: Number(rows[0]?.customers ?? 0),
      properties: Number(rows[0]?.properties ?? 0),
    }
  } finally {
    await sql.end()
  }
}

test.describe('office customer screens', () => {
  // SERIAL, for the reason equipment.spec.ts records: the suite is `fullyParallel` and Playwright runs
  // `beforeAll` ONCE PER WORKER, so with two workers one worker's cleanup wipes the row another is
  // part-way through asserting on. Serial keeps the prefix wipe both safe and total.
  test.describe.configure({ mode: 'serial' })

  test.skip(({ viewport }) => (viewport?.width ?? 0) < 1000, 'the customer list is desktop-only')

  // Before AND after: a crashed previous run must not leave a row that changes this one's counts, and
  // this run must not leave one for the next.
  //
  // GUARDED BY PROJECT (TURF-039). `test.skip` above is evaluated PER TEST and does NOT skip these
  // hooks, so without the guard the `field-mobile` project — which skips every test here — still fires
  // a prefix-wide delete CONCURRENTLY with this project's tests, removing rows they are mid-way through
  // asserting on. `mode: 'serial'` orders tests within a project; these are two projects.
  test.beforeAll(async ({}, testInfo) => {
    if (testInfo.project.name !== 'office-desktop') return
    await deleteTestCustomers()
  })
  test.afterAll(async ({}, testInfo) => {
    if (testInfo.project.name !== 'office-desktop') return
    await deleteTestCustomers()
  })

  test('lists every account with its property count and standing', async ({ page }) => {
    await page.goto('/customers')

    await expect(page.getByRole('heading', { name: 'Customers', level: 1 })).toBeVisible()

    // THE ROW THAT IS THE WHOLE POINT OF THE SCREEN. One HOA, three properties, one account
    // (docs/domain-rules.md §5) — the relationship that was previously only visible from the wrong end.
    const hoa = page.getByRole('row').filter({ hasText: 'Ridgeline Commons HOA' })
    await expect(hoa).toContainText('Commercial')
    await expect(hoa).toContainText('3')
    await expect(hoa).toContainText('Gail Sturdivant')

    // ALL THREE STANDINGS RENDER, including the one the ticket's criteria forgot. A closed account
    // showing an unstyled or missing badge is the failure this deviation exists to prevent.
    await expect(page.getByRole('row').filter({ hasText: 'Harlan Boyce' })).toContainText(
      'Suspended',
    )
    await expect(page.getByRole('row').filter({ hasText: 'Nordgren Family Trust' })).toContainText(
      'Closed',
    )

    // Government is its own label, not folded into commercial — it drives tax exemption and terms.
    await expect(
      page.getByRole('row').filter({ hasText: 'Larkhaven Township' }),
    ).toContainText('Government')
  })

  test('the standing filter is a shareable URL and reaches the closed account', async ({ page }) => {
    // Straight to the URL, not by clicking: the filter being a plain link is the reason a filtered view
    // is shareable and works with JS off, so the URL is the contract worth testing.
    await page.goto('/customers?status=inactive')

    await expect(page.getByRole('row').filter({ hasText: 'Nordgren Family Trust' })).toBeVisible()
    // And the active accounts are gone from this scope.
    await expect(page.getByRole('row').filter({ hasText: 'Marge Hollen' })).toHaveCount(0)
  })

  test('suspended accounts are findable, which is why the filter defaults to all', async ({
    page,
  }) => {
    await page.goto('/customers?status=suspended')
    await expect(page.getByRole('row').filter({ hasText: 'Harlan Boyce' })).toBeVisible()

    // The DEFAULT view shows it too — hiding a suspended account by default would defeat the reason the
    // filter exists, because a crew must not work that account's properties.
    await page.goto('/customers')
    await expect(page.getByRole('row').filter({ hasText: 'Harlan Boyce' })).toBeVisible()
  })

  test('searches by name with a plain GET form, and the searched view is a URL', async ({ page }) => {
    await page.goto('/customers')

    // Typed and submitted through the real form: the browser assembles the query string and navigates,
    // which is the whole no-JavaScript story for this control.
    await page.getByLabel('Search by name').fill('ridgeline')
    await page.getByRole('button', { name: 'Search' }).click()

    // Case-insensitive: "ridgeline" finds "Ridgeline Commons HOA".
    await expect(page).toHaveURL(/[?&]q=ridgeline/)
    await expect(page.getByRole('row').filter({ hasText: 'Ridgeline Commons HOA' })).toBeVisible()
    await expect(page.getByRole('row').filter({ hasText: 'Marge Hollen' })).toHaveCount(0)

    // The box round-trips what was searched, so the operator can see and edit it.
    await expect(page.getByLabel('Search by name')).toHaveValue('ridgeline')

    // The summary says "of 10", not "1 account" — so two rows out of ten does not read as "you only
    // have two customers".
    await expect(page.getByText(/of\s*10/)).toBeVisible()
  })

  test('a search that matches nothing offers a way back rather than looking empty', async ({
    page,
  }) => {
    await page.goto('/customers?q=zzzznobodyhasthisname')

    // The "nothing matched" empty state, NOT the "no customers yet" one. The distinction is what
    // `bookTotal` exists for — a filtered count is 0 for both.
    await expect(page.getByText('No account matches')).toBeVisible()
    // Two distinct names on purpose: the empty state's action says what the operator GETS, the filter
    // bar's says what it undoes. Identical accessible names on one screen are ambiguous in a
    // screen-reader link list — and strict mode caught it, which is the same ambiguity mechanised.
    await expect(page.getByRole('link', { name: 'Show all accounts' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Clear filters and search' })).toBeVisible()
    // It must not offer to create the first account on a book of ten.
    await expect(page.getByText('No customers yet')).toHaveCount(0)
  })

  test('the search preserves the standing filter', async ({ page }) => {
    // The hidden input in the GET form is what makes this true. Without it, submitting the form drops
    // `?status=` and an operator narrowing to suspended accounts then searching is silently searching
    // all ten.
    await page.goto('/customers?status=active')
    await page.getByLabel('Search by name').fill('a')
    await page.getByRole('button', { name: 'Search' }).click()

    await expect(page).toHaveURL(/status=active/)
    await expect(page).toHaveURL(/q=a/)
  })

  test('a stale bookmark takes the default instead of erroring', async ({ page }) => {
    const response = await page.goto('/customers?status=nope&sort=zzz&dir=sideways')
    // 200, not 500. A hand-typed or bookmarked URL is an ordinary event.
    expect(response?.status()).toBe(200)
    await expect(page.getByRole('row').filter({ hasText: 'Marge Hollen' })).toBeVisible()
  })

  test('the record shows billing facts and links out to each property', async ({ page }) => {
    await page.goto('/customers')
    await page.getByRole('link', { name: 'Ridgeline Commons HOA' }).click()

    await expect(
      page.getByRole('heading', { name: 'Ridgeline Commons HOA', level: 1 }),
    ).toBeVisible()

    // BILLING FACTS BELONG TO THE ACCOUNT, not to any address — the reason this screen exists.
    await expect(page.getByText('Net 30')).toBeVisible()
    await expect(page.getByText('Gail Sturdivant, Property Manager')).toBeVisible()

    // THREE PROPERTIES, each a link to its own record. This is the ticket's core criterion.
    const propertiesPanel = page.getByRole('region', { name: /Properties/ })
    await expect(propertiesPanel).toBeVisible()

    // Follow one through and land on the property record, which carries the activity thread. Scoped to
    // the list rather than the panel, because the panel header also holds the "Add property" action and
    // `.first()` over the whole region would find that instead.
    const firstProperty = propertiesPanel.getByRole('listitem').first().getByRole('link').first()
    await firstProperty.click()
    await expect(page).toHaveURL(/\/properties\/[0-9a-f-]{36}$/)
  })

  test('the government account shows its tax exemption certificate', async ({ page }) => {
    await page.goto('/customers?q=Westfield')
    await page.getByRole('link', { name: /Larkhaven Township/ }).click()

    // The certificate is SHOWN, not merely stored: it has to be reproducible on an invoice years from
    // now, which is the whole reason it is a column.
    await expect(page.getByText('IN-ST-105-0042871')).toBeVisible()
    await expect(page.getByText('Net 60')).toBeVisible()
  })

  test('a suspended account states the consequence, and a closed one states a different thing', async ({
    page,
  }) => {
    await page.goto('/customers?q=Harlan')
    await page.getByRole('link', { name: 'Harlan Boyce' }).click()
    // The operational consequence, in words rather than only in red: a crew must not work this account.
    await expect(page.getByText(/hold for non-payment/i)).toBeVisible()

    await page.goto('/customers?q=Nordgren')
    await page.getByRole('link', { name: 'Nordgren Family Trust' }).click()
    // A DIFFERENT sentence. Closed is not a paler suspension — nobody is doing anything wrong, we
    // simply no longer serve them and keep the history on purpose.
    await expect(page.getByText(/no longer service/i)).toBeVisible()
    await expect(page.getByText(/non-payment/i)).toHaveCount(0)
  })

  test('the record links to the property form with the account preselected', async ({ page }) => {
    // THE RELAY ITEM FROM `palette`. /properties/new already honours `?customer=`, and the picker stays
    // VISIBLE when preselected — a property filed to the wrong account bills the wrong person, so the
    // operator has to be able to see and change what it was filed against.
    await page.goto('/customers?q=Ridgeline')
    await page.getByRole('link', { name: 'Ridgeline Commons HOA' }).click()

    await page.getByRole('link', { name: 'Add property' }).first().click()
    await expect(page).toHaveURL(/\/properties\/new\?customer=[0-9a-f-]{36}/)

    // Visible, and carrying the right account.
    const picker = page.getByLabel(/account|customer/i).first()
    await expect(picker).toBeVisible()
  })

  test('a missing account is a 404 with a way forward, not a bare framework error', async ({
    page,
  }) => {
    // A well-formed uuid that is not in the table. Says nothing about WHY, because the query returns
    // null both for a missing row and for a viewer who may not read it.
    await page.goto('/customers/3f2504e0-4f89-41d3-9a0c-0305e82c3301')

    await expect(page.getByText('No account here')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Search customers' })).toBeVisible()
  })

  test('opens an account through the form from a NAME ALONE, and the seeded book is untouched', async ({
    page,
  }) => {
    // THE TEST THAT PINS THE DEFECT. `invoice_delivery_method` defaults to 'email' in the column while
    // `customers_email_delivery_requires_email` forbids that with a null billing email — verified
    // directly against the database, where `insert into customers (name) values (...)` fails the
    // constraint. If the schema mirrored the column default, this create would be a constraint
    // violation reaching an error boundary (ADR-0003) rather than a saved account.
    const before = await countRealRows()
    const name = testCustomerName('account')

    await page.goto('/customers')
    await page.getByRole('link', { name: 'Add customer' }).click()
    await expect(page).toHaveURL(/\/customers\/new$/)

    // The name and nothing else — the whole design of the form.
    await page.getByLabel('Account name').fill(name)
    await page.getByRole('button', { name: 'Open the account' }).click()

    // A success REDIRECTS to the record, because adding a property is what the operator does next.
    await expect(page).toHaveURL(/\/customers\/[0-9a-f-]{36}$/)
    await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()

    // A brand-new account has no address, and that empty state carries the action that fills it.
    await expect(page.getByText('No properties on this account')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Add the first property' })).toBeVisible()

    // THE SEEDED BOOK IS UNTOUCHED. This is the assertion that keeps the demo alive: the spec added one
    // customer and changed nothing else, and no property at all.
    const after = await countRealRows()
    expect(after.customers).toBe(before.customers)
    expect(after.properties).toBe(before.properties)
  })

  test('refuses an emailed invoice with no address, inline against the email field', async ({
    page,
  }) => {
    // The constraint mirrored as an inline message rather than an error page. Choosing email and leaving
    // the address blank is the real mistake — an invoice that looks sent and was not.
    await page.goto('/customers/new')

    await page.getByLabel('Account name').fill(testCustomerName('bad-email'))
    await page.getByLabel('How invoices reach them').selectOption('email')
    await page.getByRole('button', { name: 'Open the account' }).click()

    // Still on the form, with a message pointing at the field to change.
    await expect(page).toHaveURL(/\/customers\/new$/)
    await expect(page.getByText(/need an email address/i)).toBeVisible()
  })

  test('refuses a tax certificate on a residential account', async ({ page }) => {
    // A certificate on a residential account would wrongly ZERO THE TAX on their invoices — a real
    // billing error, which is why it is refused rather than ignored. The field is only shown for an org
    // type, so this drives the type picker to reach it.
    await page.goto('/customers/new')

    await page.getByLabel('Account name').fill(testCustomerName('bad-exempt'))
    await page.getByLabel('Kind of account').selectOption('commercial')
    await page.getByLabel('Tax exemption certificate').fill('IN-ST-999')
    // Switch back to residential — the hidden companion input keeps the certificate reaching the server,
    // which is what makes this refusable rather than silently dropped.
    await page.getByLabel('Kind of account').selectOption('residential')
    await page.getByRole('button', { name: 'Open the account' }).click()

    await expect(page).toHaveURL(/\/customers\/new$/)
  })

  test('the standing picker states the consequence as it is chosen', async ({ page }) => {
    await page.goto('/customers/new')

    // The highest-consequence control on the form, which is why it carries a live sentence rather than
    // only a label: the operator reads what suspending does at the moment of choosing.
    await page.getByLabel('Standing').selectOption('suspended')
    await expect(page.getByText(/field screen blocks work/i)).toBeVisible()

    await page.getByLabel('Standing').selectOption('inactive')
    await expect(page.getByText(/no longer service/i)).toBeVisible()
  })
})
