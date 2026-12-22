import { describe, expect, it } from 'vitest'

import { createS3FileStore, parseListObjectsPage } from './s3'

// THE LIST OPERATION (TURF-081). The orphaned-object sweep deletes whatever a listing returns and no
// row references, so a listing that drops a page, misreads a key, or loops is a deletion bug. These
// tests pin the parse, the pagination, and the signed request's shape. The signature itself shares
// `signRequest` with put/get/delete/head, which production exercises on every photo.

const config = {
  endpoint: 'https://example.r2.cloudflarestorage.com',
  bucket: 'turfops-demo-photos',
  region: 'auto',
  accessKeyId: 'AKIDEXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
}

function page(keys: string[], next?: string): string {
  const contents = keys
    .map((key) => `<Contents><Key>${key}</Key><LastModified>2026-12-20T09:00:00.000Z</LastModified><Size>1</Size></Contents>`)
    .join('')
  const tail = next === undefined
    ? '<IsTruncated>false</IsTruncated>'
    : `<IsTruncated>true</IsTruncated><NextContinuationToken>${next}</NextContinuationToken>`
  return `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult>${contents}${tail}</ListBucketResult>`
}

describe('parseListObjectsPage', () => {
  it('reads every key and its LastModified', () => {
    const parsed = parseListObjectsPage(page(['visits/a.jpg', 'visits/b.jpg']))
    expect(parsed.objects.map((object) => object.key)).toEqual(['visits/a.jpg', 'visits/b.jpg'])
    expect(parsed.objects[0]?.lastModified.toISOString()).toBe('2026-12-20T09:00:00.000Z')
    expect(parsed.nextToken).toBeNull()
  })

  it('unescapes XML in a key', () => {
    expect(parseListObjectsPage(page(['info/a&amp;b.jpg'])).objects[0]?.key).toBe('info/a&b.jpg')
  })

  it('returns the continuation token of a truncated page', () => {
    expect(parseListObjectsPage(page(['visits/a.jpg'], 'token-1')).nextToken).toBe('token-1')
  })

  it('reads an empty listing as no objects', () => {
    expect(parseListObjectsPage(page([])).objects).toEqual([])
  })

  it('refuses a truncated page with no token, rather than stopping early', () => {
    // Stopping early would be "safe" for a sweep, but it would hide a broken endpoint indefinitely.
    expect(() => parseListObjectsPage('<ListBucketResult><IsTruncated>true</IsTruncated></ListBucketResult>')).toThrow(
      /no continuation token/,
    )
  })

  it('refuses an object without a LastModified, since the grace period depends on it', () => {
    expect(() => parseListObjectsPage('<Contents><Key>visits/a.jpg</Key></Contents>')).toThrow(/LastModified/)
  })
})

describe('createS3FileStore().list', () => {
  it('follows continuation tokens across pages and signs each request', async () => {
    const requests: { url: string; headers: Record<string, string> }[] = []
    const pages = [page(['visits/a.jpg'], 'next page'), page(['visits/b.jpg'])]
    const fetchImpl = (async (url: string, init: RequestInit) => {
      requests.push({ url, headers: init.headers as Record<string, string> })
      return new Response(pages.shift() ?? '', { status: 200 })
    }) as unknown as typeof fetch

    const store = createS3FileStore(config, { fetchImpl, now: () => new Date('2026-12-21T12:00:00Z') })
    const result = await store.list('visits/')

    expect(result.ok && result.data.map((object) => object.key)).toEqual(['visits/a.jpg', 'visits/b.jpg'])
    expect(requests).toHaveLength(2)
    // Bucket-level path, canonical query sorted by name, slash in the prefix escaped.
    expect(requests[0]?.url).toBe(
      'https://example.r2.cloudflarestorage.com/turfops-demo-photos?list-type=2&prefix=visits%2F',
    )
    expect(requests[1]?.url).toBe(
      'https://example.r2.cloudflarestorage.com/turfops-demo-photos?continuation-token=next%20page&list-type=2&prefix=visits%2F',
    )
    expect(requests[0]?.headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20261221\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    )
  })

  it('reports a refused listing as unavailable, so the sweep deletes nothing', async () => {
    const fetchImpl = (async () => new Response('<Error><Code>SignatureDoesNotMatch</Code></Error>', { status: 403 })) as unknown as typeof fetch
    const store = createS3FileStore(config, { fetchImpl })
    const result = await store.list('visits/')
    expect(result.ok).toBe(false)
  })

  it('gives up after the page cap instead of looping on an endpoint that never ends', async () => {
    const fetchImpl = (async () => new Response(page(['visits/a.jpg'], 'again'), { status: 200 })) as unknown as typeof fetch
    const store = createS3FileStore(config, { fetchImpl })
    const result = await store.list('visits/')
    expect(result.ok).toBe(false)
  })
})
