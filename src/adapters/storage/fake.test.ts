import { describe, expect, it } from 'vitest'

import { createFakeFileStore } from './fake'
import { STORAGE_ERROR_CODES, buildVisitPhotoKey, isStorableImageType } from './types'

const BODY = new Uint8Array([1, 2, 3, 4])

describe('createFakeFileStore', () => {
  it('stores and reads back an object', async () => {
    const store = createFakeFileStore()

    const put = await store.put({ key: 'visits/a.jpg', body: BODY, contentType: 'image/jpeg' })
    const got = await store.get('visits/a.jpg')

    expect(put.ok).toBe(true)
    if (put.ok) expect(put.data.byteSize).toBe(4)
    expect(got.ok).toBe(true)
    if (got.ok) expect([...got.data.body]).toEqual([1, 2, 3, 4])
  })

  it('rejects an empty key', async () => {
    const store = createFakeFileStore()

    const result = await store.put({ key: '  ', body: BODY, contentType: 'image/jpeg' })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(STORAGE_ERROR_CODES.invalidObject)
  })

  it('rejects an empty body — a failed upload must not be recorded as a success', async () => {
    const store = createFakeFileStore()

    const result = await store.put({
      key: 'visits/a.jpg',
      body: new Uint8Array(),
      contentType: 'image/jpeg',
    })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(STORAGE_ERROR_CODES.invalidObject)
  })

  it('reports a missing object as NOT_FOUND rather than throwing', async () => {
    const store = createFakeFileStore()

    const result = await store.get('nope.jpg')

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(STORAGE_ERROR_CODES.notFound)
  })

  it('signs a URL with an expiry derived from the injected clock', async () => {
    const now = new Date('2026-08-21T12:00:00Z')
    const store = createFakeFileStore(() => now)
    await store.put({ key: 'visits/a.jpg', body: BODY, contentType: 'image/jpeg' })

    const result = await store.getSignedUrl('visits/a.jpg', 3600)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.expiresAt.toISOString()).toBe('2026-08-21T13:00:00.000Z')
  })

  it('refuses to sign a URL for an object that does not exist', async () => {
    const store = createFakeFileStore()

    const result = await store.getSignedUrl('nope.jpg', 3600)

    expect(result.ok).toBe(false)
  })

  it('treats delete as idempotent, so a retried delete is not an error', async () => {
    const store = createFakeFileStore()
    await store.put({ key: 'visits/a.jpg', body: BODY, contentType: 'image/jpeg' })

    const first = await store.delete('visits/a.jpg')
    const second = await store.delete('visits/a.jpg')

    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    expect(store.keys).toEqual([])
  })

  it('reports existence without transferring the body', async () => {
    const store = createFakeFileStore()
    await store.put({ key: 'visits/a.jpg', body: BODY, contentType: 'image/jpeg' })

    const present = await store.exists('visits/a.jpg')
    const absent = await store.exists('nope.jpg')

    expect(present).toEqual({ ok: true, data: true })
    expect(absent).toEqual({ ok: true, data: false })
  })

  it('fails the next call only, so a retry path is testable', async () => {
    const store = createFakeFileStore()
    store.failNextWith(STORAGE_ERROR_CODES.unavailable)

    const failed = await store.put({ key: 'a.jpg', body: BODY, contentType: 'image/jpeg' })
    const recovered = await store.put({ key: 'a.jpg', body: BODY, contentType: 'image/jpeg' })

    expect(failed.ok).toBe(false)
    expect(recovered.ok).toBe(true)
  })
})

describe('buildVisitPhotoKey', () => {
  it('generates a date-partitioned, server-controlled key', () => {
    const result = buildVisitPhotoKey({
      visitId: '11111111-1111-4111-8111-111111111111',
      contentType: 'image/jpeg',
      takenAt: new Date('2026-08-21T14:30:00Z'),
      randomId: 'abc123',
    })

    expect(result).toEqual({
      ok: true,
      data: 'visits/2026-08-21/11111111-1111-4111-8111-111111111111/abc123.jpg',
    })
  })

  it('discards the uploaded filename entirely — no traversal reaches the key', () => {
    // There is no filename parameter to attack: the caller cannot influence the key beyond the
    // visit id and the content type. This test documents that as a deliberate design property.
    const result = buildVisitPhotoKey({
      visitId: '11111111-1111-4111-8111-111111111111',
      contentType: 'image/png',
      takenAt: new Date('2026-08-21T14:30:00Z'),
      randomId: 'xyz',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data).not.toContain('..')
    expect(result.data.endsWith('.png')).toBe(true)
  })

  it('rejects a content type that is not a supported image', () => {
    const result = buildVisitPhotoKey({
      visitId: '11111111-1111-4111-8111-111111111111',
      // A PDF or an SVG (which can carry script) must never be stored as a photo.
      contentType: 'image/svg+xml',
      takenAt: new Date('2026-08-21T14:30:00Z'),
      randomId: 'xyz',
    })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(STORAGE_ERROR_CODES.invalidObject)
  })
})

describe('isStorableImageType', () => {
  it('accepts the phone camera formats and rejects everything else', () => {
    expect(isStorableImageType('image/jpeg')).toBe(true)
    expect(isStorableImageType('image/heic')).toBe(true)
    expect(isStorableImageType('image/svg+xml')).toBe(false)
    expect(isStorableImageType('application/pdf')).toBe(false)
    expect(isStorableImageType('text/html')).toBe(false)
  })
})
