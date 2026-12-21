import postgres from 'postgres'
import { expect, test } from './fixtures'

import { propertyId } from '../src/db/seed/data'

// WHERE SNOW MAY NOT BE PILED, END TO END (TURF-037): the office types it on the property form, it is
// stored, and the record shows it as a flagged standing note. The unit suite proves the derivation and
// the schema; neither can see a form field whose `name` does not reach the action, which is the
// failure this guards (handoff: "test the path, not a layer").
//
// THE SEEDED PROPERTY IS EDITED AND RESTORED. Creating a fresh property would call the Census geocoder
// from `createProperty`, and a spec must not depend on the network. The column's prior value is read
// before the test and written back after, so a failed run leaves the seed as it found it.

const PROPERTY = propertyId('petrosky-fallbrook')

function connect() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set; the snow-pile spec performs real writes.')
  return postgres(url, { max: 1, onnotice: () => {} })
}

async function readRestriction(): Promise<string | null> {
  const sql = connect()
  try {
    const [row] = await sql`select snow_pile_restrictions from properties where id = ${PROPERTY}`
    return row === undefined ? null : (row.snow_pile_restrictions as string | null)
  } finally {
    await sql.end()
  }
}

async function writeRestriction(value: string | null): Promise<void> {
  const sql = connect()
  try {
    await sql`update properties set snow_pile_restrictions = ${value} where id = ${PROPERTY}`
  } finally {
    await sql.end()
  }
}

test.describe.configure({ mode: 'serial' })

test.describe('where snow may not be piled, on the office property record', () => {
  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) < 1000,
    'the property form is an office screen; office-desktop holds the office session',
  )

  let seeded: string | null = null
  test.beforeAll(async () => {
    seeded = await readRestriction()
  })
  test.afterEach(async () => {
    await writeRestriction(seeded)
  })

  test('the seeded restriction is a flagged standing note on the record', async ({ page }) => {
    expect(seeded, 'the seed should give petrosky-fallbrook a pile restriction').not.toBeNull()
    await page.goto(`/properties/${PROPERTY}`)
    const notes = page.getByRole('region', { name: /crew notes/i })
    // The spoken flag label, not only the glyph: an icon alone is invisible to a screen reader.
    await expect(notes.getByText('Where not to pile snow:')).toBeAttached()
    await expect(notes.getByText(/Don’t pile snow: Nothing on the back lawn/)).toBeVisible()
  })

  test('a restriction typed on the form reaches the column and the record', async ({ page }) => {
    await page.goto(`/properties/${PROPERTY}/edit`)
    const field = page.getByLabel('Where not to pile snow')
    await field.fill('Not over the hydrant at the curb')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page).toHaveURL(new RegExp(`/properties/${PROPERTY}$`))

    expect(await readRestriction()).toBe('Not over the hydrant at the curb')
    await expect(
      page.getByText('Don’t pile snow: Not over the hydrant at the curb'),
    ).toBeVisible()
  })

  test('clearing the field clears the flag, rather than leaving an empty amber line', async ({
    page,
  }) => {
    await page.goto(`/properties/${PROPERTY}/edit`)
    await page.getByLabel('Where not to pile snow').fill('   ')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page).toHaveURL(new RegExp(`/properties/${PROPERTY}$`))

    expect(await readRestriction()).toBeNull()
    await expect(page.getByText(/Don’t pile snow/)).toHaveCount(0)
  })
})
