import { describe, expect, it, vi } from 'vitest'

import { createFakeFileStore } from '@/adapters/storage/fake'
import type { PlaceholderRenderer } from '@/adapters/storage/placeholder'
import { ok } from '@/lib/result'

import {
  describePhotoObjectReport,
  objectStorageConfigured,
  uploadSeededPhotoObjects,
  type SeededPhotoObject,
} from './photo-objects'

// TURF-044 — the seed writes photo ROWS and, until this module, no OBJECTS.

const ROWS: SeededPhotoObject[] = [
  { id: 'id-1', storageKey: 'visits/2026/01/14/a/lot-cleared.jpg', caption: 'Lot cleared' },
  { id: 'id-2', storageKey: 'visits/2026/01/14/b/walk-sanded.jpg', caption: null },
]

/** A renderer that returns three bytes, so a test asserts plumbing rather than re-testing sharp
 *  (which src/adapters/storage/sharp-placeholder.test.ts covers against the real binding). */
function stubRenderer(): PlaceholderRenderer & { calls: number } {
  const stub = {
    calls: 0,
    async render() {
      stub.calls += 1
      return ok({
        bytes: new Uint8Array([1, 2, 3]) as Uint8Array<ArrayBuffer>,
        contentType: 'image/jpeg' as const,
        width: 1280,
        height: 960,
      })
    },
  }
  return stub
}

/** Captures the byte_size write-back without a database. */
function fakeWriter() {
  const updates: { id: unknown; byteSize: unknown }[] = []
  return {
    updates,
    update() {
      return {
        set(values: { byteSize?: number }) {
          return {
            where(condition: unknown) {
              updates.push({ id: condition, byteSize: values.byteSize })
              return Promise.resolve()
            },
          }
        },
      }
    },
  }
}

describe('objectStorageConfigured', () => {
  it.each([
    [{ S3_ENDPOINT: 'https://x.r2.cloudflarestorage.com' }, true],
    [{ S3_ENDPOINT: '' }, false],
    [{}, false],
  ])('%o -> %s', (env, expected) => {
    expect(objectStorageConfigured(env as NodeJS.ProcessEnv)).toBe(expected)
  })
})

describe('uploadSeededPhotoObjects', () => {
  it('uploads one object per row', async () => {
    const store = createFakeFileStore()
    const report = await uploadSeededPhotoObjects(fakeWriter() as never, ROWS, {
      fileStore: store,
      renderer: stubRenderer(),
    })

    expect(report).toMatchObject({ uploaded: 2, skipped: 0, failed: 0 })
    expect(store.keys).toEqual([
      'visits/2026/01/14/a/lot-cleared.jpg',
      'visits/2026/01/14/b/walk-sanded.jpg',
    ])
  })

  it('writes back the byte size it actually stored', async () => {
    // The value in ./data.ts is a hand-written ~240KB. Leaving it disagreeing with the object would
    // put a demonstrably false number in a column the office UI may display.
    const writer = fakeWriter()
    await uploadSeededPhotoObjects(writer as never, ROWS, {
      fileStore: createFakeFileStore(),
      renderer: stubRenderer(),
    })
    expect(writer.updates.map((update) => update.byteSize)).toEqual([3, 3])
  })

  it('is idempotent: a second run re-renders and re-uploads nothing', async () => {
    const store = createFakeFileStore()
    const renderer = stubRenderer()
    await uploadSeededPhotoObjects(fakeWriter() as never, ROWS, { fileStore: store, renderer })
    const second = await uploadSeededPhotoObjects(fakeWriter() as never, ROWS, { fileStore: store, renderer })

    expect(second).toMatchObject({ uploaded: 0, skipped: 2, failed: 0 })
    // The render is the expensive half, so the skip has to happen BEFORE it, not before the PUT.
    expect(renderer.calls).toBe(2)
  })

  it('reconciles byte_size on a skipped row', async () => {
    // THE BUG THIS PINS, found by querying the deployed database rather than by a test. The seed's ROW
    // upsert rewrites `byte_size` from the hand-written literal in ./data.ts on every run. So a second
    // `npm run db:seed` restored all fourteen fabricated sizes and then skipped the upload, leaving
    // the objects right and every row wrong — one run away from un-fixing the ticket.
    const store = createFakeFileStore()
    await uploadSeededPhotoObjects(fakeWriter() as never, ROWS, {
      fileStore: store,
      renderer: stubRenderer(),
    })

    const writer = fakeWriter()
    const report = await uploadSeededPhotoObjects(writer as never, ROWS, {
      fileStore: store,
      renderer: stubRenderer(),
    })

    expect(report.skipped).toBe(2)
    // Measured from the stored object, not from the row and not from a fresh render.
    expect(writer.updates.map((update) => update.byteSize)).toEqual([3, 3])
  })

  it('skips without reconciling when the stored object cannot be read', async () => {
    // A GET that fails must not be read as "zero bytes" — `byte_size` has a `> 0` check constraint,
    // so writing that would abort the whole seed transaction over an unreadable object.
    const store = createFakeFileStore()
    await uploadSeededPhotoObjects(fakeWriter() as never, ROWS, {
      fileStore: store,
      renderer: stubRenderer(),
    })
    store.get = async () => ({
      ok: false as const,
      error: { code: 'STORAGE_UNAVAILABLE', message: 'unreadable' },
    })

    const writer = fakeWriter()
    const report = await uploadSeededPhotoObjects(writer as never, ROWS, {
      fileStore: store,
      renderer: stubRenderer(),
    })

    expect(report).toMatchObject({ skipped: 2, failed: 0 })
    expect(writer.updates).toEqual([])
  })

  it('substitutes a caption for a row that has none', async () => {
    const captions: string[] = []
    await uploadSeededPhotoObjects(fakeWriter() as never, ROWS, {
      fileStore: createFakeFileStore(),
      renderer: {
        async render(input) {
          captions.push(input.caption)
          return ok({
            bytes: new Uint8Array([1]) as Uint8Array<ArrayBuffer>,
            contentType: 'image/jpeg' as const,
            width: 1,
            height: 1,
          })
        },
      },
    })
    expect(captions).toEqual(['Lot cleared', 'Seeded service photo'])
  })

  it('counts a storage failure rather than throwing, and keeps going', async () => {
    // `failNextWith` trips the `exists` probe, which is the FIRST call the loop makes — so this also
    // pins the behaviour that a failed existence check is not read as "absent". Treating it as
    // absent would push on to a PUT that fails for the same reason and report the wrong error.
    //
    // The seed's exit code is what turns this into a loud failure; this function's job is to finish
    // the batch and report. One bad object must not cost the other thirteen.
    const store = createFakeFileStore()
    store.failNextWith('STORAGE_UNAVAILABLE')
    const report = await uploadSeededPhotoObjects(fakeWriter() as never, ROWS, {
      fileStore: store,
      renderer: stubRenderer(),
    })

    expect(report.failed).toBe(1)
    expect(report.uploaded).toBe(1)
  })

  it('does not write back a byte size for a row that never reached storage', async () => {
    const store = createFakeFileStore()
    store.failNextWith('STORAGE_UNAVAILABLE')
    const writer = fakeWriter()
    await uploadSeededPhotoObjects(writer as never, ROWS, {
      fileStore: store,
      renderer: stubRenderer(),
    })
    expect(writer.updates).toHaveLength(1)
  })

  it('counts a failed PUT and leaves the row untouched', async () => {
    // Distinct from the case above: there the `exists` probe failed, here the object is confirmed
    // absent and the WRITE fails. Both must count, and neither may write back a byte size for bytes
    // that are not in the bucket.
    const store = createFakeFileStore()
    const writer = fakeWriter()
    const put = store.put.bind(store)
    let first = true
    store.put = async (input) => {
      if (first) {
        first = false
        return { ok: false as const, error: { code: 'STORAGE_UNAVAILABLE', message: 'no bucket' } }
      }
      return put(input)
    }

    const report = await uploadSeededPhotoObjects(writer as never, ROWS, {
      fileStore: store,
      renderer: stubRenderer(),
    })

    expect(report).toMatchObject({ uploaded: 1, failed: 1 })
    expect(writer.updates).toHaveLength(1)
    expect(store.keys).toEqual(['visits/2026/01/14/b/walk-sanded.jpg'])
  })

  it('reports a render failure without attempting the upload', async () => {
    const store = createFakeFileStore()
    const report = await uploadSeededPhotoObjects(fakeWriter() as never, ROWS, {
      fileStore: store,
      renderer: {
        async render() {
          return { ok: false as const, error: { code: 'PLACEHOLDER_RENDERER_UNAVAILABLE', message: 'no sharp' } }
        },
      },
    })
    expect(report).toMatchObject({ uploaded: 0, failed: 2 })
    expect(store.keys).toEqual([])
  })

  it('skips cleanly when object storage is unconfigured', async () => {
    // Storage-less is a SUPPORTED state (local development, and the demo before R2 existed), so this
    // is not a failure — but it must be visible. A silent skip is what produced 16 broken images.
    vi.stubEnv('S3_ENDPOINT', '')
    const report = await uploadSeededPhotoObjects(fakeWriter() as never, ROWS)
    vi.unstubAllEnvs()

    expect(report.storageUnconfigured).toBe(true)
    expect(report.failed).toBe(0)
    expect(describePhotoObjectReport(report)).toMatch(/SKIPPED/)
    expect(describePhotoObjectReport(report)).toMatch(/404/)
  })
})

describe('describePhotoObjectReport', () => {
  it('names the failure count when there is one', () => {
    const line = describePhotoObjectReport({ uploaded: 12, skipped: 0, failed: 2, storageUnconfigured: false })
    expect(line).toMatch(/12 uploaded/)
    expect(line).toMatch(/2 FAILED/)
  })

  it('says nothing about failures when there are none', () => {
    const line = describePhotoObjectReport({ uploaded: 0, skipped: 14, failed: 0, storageUnconfigured: false })
    expect(line).toMatch(/14 already present/)
    expect(line).not.toMatch(/FAILED/)
  })
})
