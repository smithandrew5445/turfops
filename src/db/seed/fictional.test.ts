import { describe, expect, it } from 'vitest'

import { userRows } from './accounts'
import { assistRows, customerRows, photoRows, propertyRows, visitRows } from './data'
import { leadEventRows, leadRows } from './leads'

// THE DEMO DATA POINTS AT NOTHING REAL. This file is the tripwire for a legal requirement, not a style
// preference: the seed is public on the demo and in the repository, and it carries gate codes, dogs,
// and "she works nights". An earlier version put those beside real Maple Grove homes and real
// businesses, with coordinates on the actual rooftops and a crew-screen link that opened them.
//
// Every rule below is one a well-meaning edit could break by adding "one realistic property".

/**
 * Open water in mid Lake Superior, Cook County MN waters. Verified on 2026-12-11 against the Census
 * geographies API on a 5x5 grid over the whole box, every sample a water-only 2020 block with zero land
 * area; the nearest shore is about 20 km north. A coordinate outside this box has not been checked, and
 * a coordinate on land is a pin on somebody's property.
 */
const OPEN_WATER = { minLat: 47.4, maxLat: 47.65, minLng: -90.0, maxLng: -89.8 }

/** The only telephone range guaranteed never to be assigned: NANP reserves 555-0100 to 555-0199. */
const FICTIONAL_PHONE = /^\(\d{3}\) 555-01\d{2}$/

/** RFC 2606 reserves example.com/.net/.org and the .example TLD; mail there reaches nobody. */
const RESERVED_EMAIL = /@(?:[a-z0-9-]+\.)*(?:example\.(?:com|net|org)|[a-z0-9-]+\.example)$/i

/** The real geography the seed used before it was fictionalised. None of it may come back. */
const REAL_PLACES =
  /Maple Grove|Plymouth|Rogers|Kingsview|Ranchview|Lawndale|Ithaca|Orchid Ln|Hemlock Ln|Grove Dr|Fountains Dr|Rice Lake|Territorial|Elm Creek|Weaver Lake|Zachary|Arbor Lakes|Callahan|Bexley|Westfield|Quaker|Rangeline|Zionsville|Eagletown|146th|96th/i

describe('the seed is fictional', () => {
  it('puts every coordinate in verified open water', () => {
    const geocoded = propertyRows.filter((p) => p.latitude != null && p.longitude != null)
    expect(geocoded.length, 'no geocoded properties, so this would pass vacuously').toBeGreaterThan(0)

    for (const property of geocoded) {
      const lat = Number(property.latitude)
      const lng = Number(property.longitude)
      const where = `${property.addressLine1}: ${lat},${lng}`
      expect(lat, where).toBeGreaterThanOrEqual(OPEN_WATER.minLat)
      expect(lat, where).toBeLessThanOrEqual(OPEN_WATER.maxLat)
      expect(lng, where).toBeGreaterThanOrEqual(OPEN_WATER.minLng)
      expect(lng, where).toBeLessThanOrEqual(OPEN_WATER.maxLng)
    }
  })

  it('uses only phone numbers reserved for fiction', () => {
    const phones = [
      ...customerRows.flatMap((c) => (c.billingPhone ? [c.billingPhone] : [])),
      ...leadRows.flatMap((lead) => (lead.phone ? [lead.phone] : [])),
    ]
    expect(phones.length).toBeGreaterThan(0)
    for (const phone of phones) expect(phone).toMatch(FICTIONAL_PHONE)
  })

  it('uses only email domains that cannot deliver to anyone', () => {
    const emails = [
      ...customerRows.flatMap((c) => (c.billingEmail ? [c.billingEmail] : [])),
      ...leadRows.flatMap((lead) => (lead.email ? [lead.email] : [])),
      ...userRows.map((u) => u.email),
    ]
    expect(emails.length).toBeGreaterThan(0)
    for (const email of emails) expect(email).toMatch(RESERVED_EMAIL)
  })

  it('names no real place or business that the seed once used', () => {
    // Visits and photos too: their keys feed the ids, and a photo's storage key is a visible URL path.
    // Until 2026-12-21 the keys and storage paths still said "callahan-rangeline" and the like.
    const text = JSON.stringify([customerRows, propertyRows, visitRows, photoRows, assistRows, leadRows, leadEventRows], (_key, value: unknown) =>
      typeof value === 'bigint' ? value.toString() : value)
    expect(text.match(REAL_PLACES)?.[0] ?? null).toBeNull()
  })
})
