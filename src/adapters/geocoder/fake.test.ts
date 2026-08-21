import { describe, expect, it } from 'vitest'

import { createFakeGeocoder } from './fake'
import { GEOCODER_ERROR_CODES, type GeocodeQuery } from './types'

const QUERY: GeocodeQuery = {
  addressLine1: '1600 Pennsylvania Ave NW',
  city: 'Washington',
  state: 'DC',
  postalCode: '20500',
}

describe('createFakeGeocoder', () => {
  it('returns the seeded coordinates as decimal strings', async () => {
    const geocoder = createFakeGeocoder([
      { query: QUERY, latitude: '38.897700', longitude: '-77.036500' },
    ])

    const result = await geocoder.geocode(QUERY)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    // Strings, not numbers: the numeric(9,6) column round-trips exactly and a float would drift.
    expect(result.data.latitude).toBe('38.897700')
    expect(result.data.longitude).toBe('-77.036500')
    expect(result.data.source).toBe('census')
  })

  it('matches regardless of case and extra whitespace', async () => {
    const geocoder = createFakeGeocoder([
      { query: QUERY, latitude: '38.897700', longitude: '-77.036500' },
    ])

    const result = await geocoder.geocode({
      addressLine1: '  1600   PENNSYLVANIA ave nw ',
      city: 'washington',
      state: 'dc',
      postalCode: ' 20500 ',
    })

    expect(result.ok).toBe(true)
  })

  it('returns NO_MATCH for an unseeded address rather than throwing', async () => {
    const geocoder = createFakeGeocoder()

    const result = await geocoder.geocode(QUERY)

    // A rural or new-construction address must stay serviceable without coordinates.
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(GEOCODER_ERROR_CODES.noMatch)
  })

  it('rejects a blank street address as an invalid query', async () => {
    const geocoder = createFakeGeocoder()

    const result = await geocoder.geocode({ ...QUERY, addressLine1: '   ' })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(GEOCODER_ERROR_CODES.invalidQuery)
  })

  it('rejects a blank postal code as an invalid query', async () => {
    const geocoder = createFakeGeocoder()

    const result = await geocoder.geocode({ ...QUERY, postalCode: '' })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(GEOCODER_ERROR_CODES.invalidQuery)
  })

  it('records every call, so the geocode-once rule is assertable by count', async () => {
    const geocoder = createFakeGeocoder([
      { query: QUERY, latitude: '38.897700', longitude: '-77.036500' },
    ])

    await geocoder.geocode(QUERY)
    await geocoder.geocode(QUERY)

    expect(geocoder.calls).toHaveLength(2)
  })

  it('fails the next call only, then recovers', async () => {
    const geocoder = createFakeGeocoder([
      { query: QUERY, latitude: '38.897700', longitude: '-77.036500' },
    ])
    geocoder.failNextWith(GEOCODER_ERROR_CODES.unavailable)

    const failed = await geocoder.geocode(QUERY)
    const recovered = await geocoder.geocode(QUERY)

    expect(failed.ok).toBe(false)
    expect(recovered.ok).toBe(true)
  })

  it('never leaks a vendor error shape — only our codes', async () => {
    const geocoder = createFakeGeocoder()

    const result = await geocoder.geocode(QUERY)

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(Object.values(GEOCODER_ERROR_CODES)).toContain(result.error.code)
    expect(result.error.message).not.toMatch(/census|http|json/i)
  })
})
