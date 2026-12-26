import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// THE NIGHTLY RESET ALSO UPLOADS MISSING SEED OBJECTS (TURF-079).
//
// THE BUG. The reset restored the seed's photo rows every night but uploaded no objects, so the
// deployed demo showed signed URLs that returned `NoSuchKey`. These tests pin three behaviours: the
// reset uploads both kinds of seeded object, it does so only after the reset transaction has
// finished, and a failed upload fails the run rather than reporting success.
//
// Everything that reaches Postgres or the bucket is mocked. The upload functions have their own
// tests, and the reset's SQL has its own integration suite.

const { calls, uploadPhotos, uploadInfoImages, sweep, storageConfigured } = vi.hoisted(() => ({
  calls: [] as string[],
  uploadPhotos: vi.fn(),
  uploadInfoImages: vi.fn(),
  sweep: vi.fn(),
  storageConfigured: { value: false },
}))

vi.mock('@/db/client', () => ({
  db: {
    transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
      const result = await fn({})
      calls.push('commit')
      return result
    }),
  },
}))
vi.mock('@/db/destructive/allowed-database', () => ({
  assertDisposableDatabase: vi.fn(() => 'turfops_demo'),
}))
vi.mock('@/db/destructive/demo-reset', () => ({
  resetDemoDatabase: vi.fn(async () => {
    calls.push('reset')
    return { purged: [], restored: [] }
  }),
}))
vi.mock('@/db/maintenance/prune-sessions', () => ({ pruneExpiredSessions: vi.fn(async () => 0) }))
vi.mock('@/db/maintenance/prune-rate-limits', () => ({ pruneExpiredRateLimits: vi.fn(async () => 0) }))

const okReport = { uploaded: 0, skipped: 0, failed: 0, storageUnconfigured: false }
vi.mock('@/db/seed/photo-objects', () => ({
  uploadSeededPhotoObjects: uploadPhotos,
  objectStorageConfigured: () => storageConfigured.value,
}))
vi.mock('@/db/destructive/orphaned-objects', () => ({ sweepOrphanedObjects: sweep }))
vi.mock('@/adapters/storage/s3', () => ({ createS3FileStore: () => ({ kind: 's3' }), s3ConfigFromEnv: () => ({}) }))
vi.mock('@/adapters/storage/retry', () => ({ withStorageRetry: (store: object) => ({ ...store, retrying: true }) }))
vi.mock('@/db/seed/info-image-objects', () => ({ uploadSeededInfoImageObjects: uploadInfoImages }))

const { GET, POST } = await import('./route')

const SECRET = 'a-test-secret-that-is-not-the-placeholder'

function authorizedRequest(): Request {
  return new Request('http://localhost:3000/api/cron/reset-demo', {
    method: 'POST',
    headers: { authorization: `Bearer ${SECRET}` },
  })
}

describe('POST /api/cron/reset-demo', () => {
  beforeEach(() => {
    calls.length = 0
    vi.clearAllMocks()
    storageConfigured.value = false
    sweep.mockImplementation(async () => {
      calls.push('sweep')
      return { listed: 0, deleted: 0, tooRecent: 0, failed: 0, skipped: null }
    })
    vi.stubEnv('CRON_SECRET', SECRET)
    uploadPhotos.mockImplementation(async (_writer: unknown, rows: readonly unknown[]) => {
      calls.push(`photos:${rows.length}`)
      return { ...okReport, uploaded: rows.length }
    })
    uploadInfoImages.mockImplementation(async (_writer: unknown, rows: readonly unknown[]) => {
      calls.push(`info:${rows.length}`)
      return { ...okReport, uploaded: rows.length }
    })
  })
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('uploads every seeded photo and info image after the reset commits', async () => {
    const { photoRows } = await import('@/db/seed/data')
    const { infoImageRows } = await import('@/db/seed/info-image-data')
    expect(photoRows.length, 'no seeded photos, so this would pass vacuously').toBeGreaterThan(0)

    const response = await POST(authorizedRequest())

    expect(response.status).toBe(200)
    expect(calls).toEqual(['reset', 'commit', `photos:${photoRows.length}`, `info:${infoImageRows.length}`])
    const body = await response.json()
    expect(body.photoObjects.uploaded).toBe(photoRows.length)
  })

  it('passes each photo row its storage key, so the object lands where the row points', async () => {
    const { photoRows } = await import('@/db/seed/data')
    await POST(authorizedRequest())

    const rows = uploadPhotos.mock.calls[0]?.[1] as { storageKey: string }[]
    expect(rows.map((row) => row.storageKey)).toEqual(photoRows.map((row) => row.storageKey))
  })

  it('fails the run when an object fails to upload', async () => {
    uploadPhotos.mockResolvedValueOnce({ ...okReport, failed: 2 })

    const response = await POST(authorizedRequest())

    expect(response.status).toBe(500)
    expect((await response.json()).photoObjects.failed).toBe(2)
  })

  it('treats an unconfigured bucket as success, the same as the seed does', async () => {
    uploadPhotos.mockResolvedValueOnce({ ...okReport, storageUnconfigured: true })
    uploadInfoImages.mockResolvedValueOnce({ ...okReport, storageUnconfigured: true })

    const response = await POST(authorizedRequest())

    expect(response.status).toBe(200)
  })

  it('uploads nothing for an unauthorized caller', async () => {
    const response = await POST(new Request('http://localhost:3000/api/cron/reset-demo', { method: 'POST' }))

    expect(response.status).toBe(404)
    expect(uploadPhotos).not.toHaveBeenCalled()
  })

  // Vercel Cron sends GET. With only POST exported, production answered 405 every night.
  it('runs the reset for the GET that Vercel Cron sends', async () => {
    const response = await GET(
      new Request('http://localhost:3000/api/cron/reset-demo', {
        headers: { authorization: `Bearer ${SECRET}` },
      }),
    )

    expect(response.status).toBe(200)
    expect(calls.slice(0, 2)).toEqual(['reset', 'commit'])
  })

  it.each([
    ['no secret', undefined],
    ['a wrong secret', 'Bearer not-the-secret'],
  ])('refuses a GET with %s before touching the database', async (_name, authorization) => {
    const response = await GET(
      new Request('http://localhost:3000/api/cron/reset-demo', {
        headers: authorization === undefined ? {} : { authorization },
      }),
    )

    expect(response.status).toBe(404)
    expect(calls).toEqual([])
  })

  // TURF-081: the orphaned-object sweep.
  it('sweeps unreferenced objects after the uploads, when storage is configured', async () => {
    storageConfigured.value = true
    vi.stubEnv('S3_BUCKET', 'turfops-demo-photos')
    const { photoRows } = await import('@/db/seed/data')

    const response = await POST(authorizedRequest())

    expect(response.status).toBe(200)
    expect(calls.at(-1)).toBe('sweep')
    expect(calls.indexOf('sweep')).toBeGreaterThan(calls.findIndex((call) => call.startsWith('info:')))
    const input = sweep.mock.calls[0]?.[2] as { bucket: string; seededKeys: string[] }
    expect(input.bucket).toBe('turfops-demo-photos')
    expect(input.seededKeys).toEqual(expect.arrayContaining(photoRows.map((row) => row.storageKey)))
  })

  it('gives the uploads and the sweep the same retrying store', async () => {
    storageConfigured.value = true
    await POST(authorizedRequest())
    const photoStore = (uploadPhotos.mock.calls[0]?.[2] as { fileStore: unknown }).fileStore
    const imageStore = (uploadInfoImages.mock.calls[0]?.[2] as { fileStore: unknown }).fileStore
    expect(photoStore).toEqual({ kind: 's3', retrying: true })
    expect(imageStore).toBe(photoStore)
    expect(sweep.mock.calls[0]?.[1]).toBe(photoStore)
  })

  it('does not sweep when storage is not configured', async () => {
    const response = await POST(authorizedRequest())
    expect(response.status).toBe(200)
    expect(sweep).not.toHaveBeenCalled()
  })

  it('fails the run when the sweep could not delete or list', async () => {
    storageConfigured.value = true
    sweep.mockResolvedValueOnce({ listed: 3, deleted: 1, tooRecent: 0, failed: 1, skipped: null })
    const response = await POST(authorizedRequest())
    expect(response.status).toBe(500)
  })
})
