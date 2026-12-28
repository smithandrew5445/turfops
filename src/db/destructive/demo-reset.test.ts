import { describe, expect, it } from 'vitest'

import { photoRows } from '@/db/seed/data'
import { photos } from '@/db/schema/photos'
import { visits } from '@/db/schema/visits'

import { PHOTO_PRESERVED_COLUMNS, restoredColumns, seededPhotosOnMovedVisits, strangerRows } from './demo-reset'
import { PURGE_ALL } from './seeded-ids'

// TURF-044. The nightly reset restores the seed's own rows over whatever a visitor left in them, and
// `photos.byte_size` is the one column it must NOT restore — the seed writes the size of the object it
// really uploaded, and this path cannot reach object storage to measure anything.
//
// Asserted as a set of column names rather than by running the reset: `resetDemoDatabase` takes a
// Drizzle writer and the integration harness speaks raw postgres-js, so a real round-trip is a larger
// piece of work than this ticket. What that leaves unverified is stated in the last test.

describe('PHOTO_PRESERVED_COLUMNS', () => {
  it('names byteSize', () => {
    expect([...PHOTO_PRESERVED_COLUMNS]).toEqual(['byteSize'])
  })

  it('names only columns that exist on the table', () => {
    // A typo here fails SILENTLY and in the worst direction: `managed.delete('bytesize')` removes
    // nothing, the restore keeps overwriting the measured size, and every test still passes.
    for (const column of PHOTO_PRESERVED_COLUMNS) {
      expect(photos, column).toHaveProperty(column)
    }
  })

  it('names only columns the seed actually writes', () => {
    // Preserving a column the seed never sets would be dead configuration pretending to be a
    // guarantee.
    const written = new Set(photoRows.flatMap((row) => Object.keys(row)))
    for (const column of PHOTO_PRESERVED_COLUMNS) {
      expect(written.has(column), column).toBe(true)
    }
  })

  it('does not preserve a column a visitor can edit', () => {
    // THE FAILURE THIS GUARDS AGAINST IS THE OPPOSITE ONE. Deducting a column from the update set
    // means a visitor's edit to it survives the nightly reset forever. `caption` is the editable
    // field on a photo, so it must never appear here — the demo would accumulate defacement.
    expect([...PHOTO_PRESERVED_COLUMNS]).not.toContain('caption')
    expect([...PHOTO_PRESERVED_COLUMNS]).not.toContain('moderationStatus')
  })
})

// TURF-080. A seeded photo left on a visit the seed has moved it off blocked every nightly reset: the
// purge kept the photo and could not delete the visit under it.
describe('seededPhotosOnMovedVisits', () => {
  const seeded = [
    { id: 'photo-a', visitId: 'visit-today' },
    { id: 'photo-b', visitId: 'visit-fixed' },
  ]

  it('finds a seeded photo the database holds on a different visit', () => {
    const held = [
      { id: 'photo-a', visitId: 'visit-yesterday' },
      { id: 'photo-b', visitId: 'visit-fixed' },
    ]
    expect(seededPhotosOnMovedVisits(held, seeded)).toEqual(['photo-a'])
  })

  it('leaves a visitor photo to the ordinary purge', () => {
    // Not seeded, so it is not this function's to delete. purgeStrangers removes it by id.
    expect(seededPhotosOnMovedVisits([{ id: 'visitor-photo', visitId: 'visit-today' }], seeded)).toEqual([])
  })

  it('finds nothing when every seeded photo is where the seed puts it', () => {
    expect(seededPhotosOnMovedVisits(seeded, seeded)).toEqual([])
  })

  it('catches the real case: the make-up photo is on a visit whose id comes from a moving date', () => {
    const makeup = photoRows.find((row) => row.storageKey.includes('growth-after-rainout'))
    expect(makeup, 'the make-up photo is gone from the seed; re-point this test').toBeDefined()
    const held = [{ id: makeup!.id as string, visitId: 'f6020d45-a46e-5d2d-abd3-1343a68b2dc3' }]
    const seed = photoRows.map((row) => ({ id: row.id as string, visitId: row.visitId as string }))
    expect(seededPhotosOnMovedVisits(held, seed)).toEqual([makeup!.id])
  })
})

describe('strangerRows', () => {
  it('refuses an empty id list, which is what a seed module that failed to load looks like', () => {
    expect(() => strangerRows('photos', photos.id, [])).toThrow(/Refusing to purge photos/)
  })

  it('leaves the delete unfiltered only for PURGE_ALL', () => {
    expect(strangerRows('photos', photos.id, PURGE_ALL)).toBeUndefined()
    expect(strangerRows('photos', photos.id, ['a-seeded-id'])).toBeDefined()
  })
})

// TURF-087. The round trip is in integration/demo-reset.test.ts; this is the rule itself.
describe('restoredColumns', () => {
  it('includes a column the seed never writes, which is how a reordered route gets put back', () => {
    expect(restoredColumns(visits)).toContain('displaySequence')
  })

  it('leaves out the key, the creation time and whatever the caller preserves', () => {
    const columns = restoredColumns(photos, PHOTO_PRESERVED_COLUMNS)
    expect(columns).toContain('caption')
    for (const kept of ['id', 'createdAt', 'byteSize']) expect(columns).not.toContain(kept)
  })
})
