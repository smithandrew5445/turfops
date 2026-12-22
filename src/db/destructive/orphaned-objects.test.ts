import { describe, expect, it, vi } from 'vitest'

import { ok } from '@/lib/result'

import { ORPHAN_GRACE_MS, isDemoBucket, orphanedKeys, sweepOrphanedObjects } from './orphaned-objects'

// TURF-081. The sweep deletes bytes nobody can restore, so each guard has a test of its own.

const NOW = new Date('2026-12-22T09:00:00Z')
const OLD = new Date(NOW.getTime() - 2 * ORPHAN_GRACE_MS)
const FRESH = new Date(NOW.getTime() - ORPHAN_GRACE_MS / 2)

describe('orphanedKeys', () => {
  const seededKeys = ['visits/2026/01/14/seeded.jpg']
  const referenced = new Set([...seededKeys, 'visits/2026/12/21/visitor-kept.jpg'])

  it('deletes an old object no row references', () => {
    const { orphaned } = orphanedKeys({
      listed: [{ key: 'visits/2026/12/20/visitor-gone.jpg', lastModified: OLD }],
      referenced,
      seededKeys,
      now: NOW,
    })
    expect(orphaned).toEqual(['visits/2026/12/20/visitor-gone.jpg'])
  })

  it('keeps every referenced object, seeded or not', () => {
    const { orphaned } = orphanedKeys({
      listed: [...referenced].map((key) => ({ key, lastModified: OLD })),
      referenced,
      seededKeys,
      now: NOW,
    })
    expect(orphaned).toEqual([])
  })

  it('keeps an unreferenced object inside the grace period, since its row may not have committed', () => {
    const result = orphanedKeys({
      listed: [{ key: 'visits/2026/12/22/uploading.jpg', lastModified: FRESH }],
      referenced,
      seededKeys,
      now: NOW,
    })
    expect(result).toEqual({ orphaned: [], tooRecent: 1 })
  })

  it('never touches a key outside the two app prefixes', () => {
    const { orphaned } = orphanedKeys({
      listed: [{ key: 'backups/db.sql.gz', lastModified: OLD }],
      referenced,
      seededKeys,
      now: NOW,
    })
    expect(orphaned).toEqual([])
  })

  it('refuses to run when a seeded key has no row, because the reference query is then suspect', () => {
    expect(() =>
      orphanedKeys({
        listed: [{ key: 'visits/2026/12/20/visitor-gone.jpg', lastModified: OLD }],
        referenced: new Set(),
        seededKeys,
        now: NOW,
      }),
    ).toThrow(/Refusing to sweep/)
  })
})

describe('isDemoBucket', () => {
  it('accepts the deployed demo bucket and refuses anything else', () => {
    expect(isDemoBucket('turfops-demo-photos')).toBe(true)
    expect(isDemoBucket('turfops-photos')).toBe(false)
    expect(isDemoBucket(undefined)).toBe(false)
  })
})

describe('sweepOrphanedObjects', () => {
  function readerWith(photoKeys: string[], imageKeys: string[]) {
    const results = [photoKeys, imageKeys].map((keys) => keys.map((key) => ({ key })))
    return {
      select: () => ({ from: async () => results.shift() ?? [] }),
    } as never
  }

  it('lists both prefixes and deletes only the orphans', async () => {
    const store = {
      list: vi.fn(async (prefix: string) =>
        ok(
          prefix === 'visits/'
            ? [
                { key: 'visits/seeded.jpg', lastModified: OLD },
                { key: 'visits/orphan.jpg', lastModified: OLD },
              ]
            : [{ key: 'info/orphan.png', lastModified: OLD }],
        ),
      ),
      delete: vi.fn(async (key: string) => ok({ key })),
    }

    const report = await sweepOrphanedObjects(readerWith(['visits/seeded.jpg'], []), store, {
      bucket: 'turfops-demo-photos',
      seededKeys: ['visits/seeded.jpg'],
      now: NOW,
    })

    expect(store.list.mock.calls.map(([prefix]) => prefix)).toEqual(['visits/', 'info/'])
    expect(store.delete.mock.calls.map(([key]) => key)).toEqual(['visits/orphan.jpg', 'info/orphan.png'])
    expect(report).toEqual({ listed: 3, deleted: 2, tooRecent: 0, failed: 0, skipped: null })
  })

  it('does nothing at all on a bucket that is not the demo’s', async () => {
    const store = { list: vi.fn(), delete: vi.fn() }
    const report = await sweepOrphanedObjects(readerWith([], []), store, {
      bucket: 'turfops-photos',
      seededKeys: [],
      now: NOW,
    })
    expect(store.list).not.toHaveBeenCalled()
    expect(store.delete).not.toHaveBeenCalled()
    expect(report.skipped).toMatch(/demo/)
  })
})
