import { describe, expect, it } from 'vitest'

import { photoRows } from '@/db/seed/data'
import { photos } from '@/db/schema/photos'

import { PHOTO_PRESERVED_COLUMNS } from './demo-reset'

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
