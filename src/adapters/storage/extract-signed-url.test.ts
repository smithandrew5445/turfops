import { describe, expect, it } from 'vitest'

import { createS3FileStore } from './s3'

import { extractSignedUrl, extractSignedUrls } from './extract-signed-url'

// A REAL SIGNED URL, produced by the app's own signer with fake credentials, rather than one typed
// out by hand. A hand-typed fixture would prove only that the helper agrees with my idea of the URL's
// shape; this proves it agrees with what `presignGet` actually writes. Signing is local: no network.
async function signedUrlFor(key: string): Promise<string> {
  const store = createS3FileStore(
    {
      endpoint: 'https://example-account.r2.cloudflarestorage.com',
      bucket: 'demo-photos',
      accessKeyId: 'AKIDEXAMPLE',
      secretAccessKey: 'not-a-real-secret',
      region: 'auto',
    },
    { now: () => new Date('2026-12-21T12:00:00Z') },
  )
  const result = await store.getSignedUrl(key, 900)
  if (!result.ok) throw new Error('signing failed in the fixture')
  return result.data.url
}

const htmlEscape = (url: string) => url.replaceAll('&', '&amp;')
const rscEscape = (url: string) => url.replaceAll('&', '\\u0026')

describe('extractSignedUrl (TURF-063)', () => {
  it('recovers the exact URL from an HTML attribute, &amp; and all', async () => {
    const url = await signedUrlFor('visits/2026/01/14/a/lot-cleared.jpg')
    const html = `<img alt="Lot cleared" src="${htmlEscape(url)}">`
    expect(extractSignedUrl(html)).toBe(url)
  })

  it('recovers it from the RSC flight payload, at both escaping depths', async () => {
    const url = await signedUrlFor('visits/2026/01/14/a/lot-cleared.jpg')
    expect(extractSignedUrl(`self.__next_f.push([1,"{\\"src\\":\\"${rscEscape(url)}\\"}"])`)).toBe(url)
    const nested = url.replaceAll('&', '\\\\u0026')
    expect(extractSignedUrl(`"{\\"src\\":\\"${nested}\\"}"`)).toBe(url)
  })

  it('returns a URL once even though the page carries it in the DOM and the payload', async () => {
    const url = await signedUrlFor('a.jpg')
    const page = `<img src="${htmlEscape(url)}"><script>push("${rscEscape(url)}")</script>`
    expect(extractSignedUrls(page)).toEqual([url])
  })

  it('picks the URL for a named object when the page carries several', async () => {
    const first = await signedUrlFor('visits/a/before.jpg')
    const second = await signedUrlFor('visits/a/after.jpg')
    const page = `<img src="${htmlEscape(first)}"><img src="${htmlEscape(second)}">`
    expect(extractSignedUrl(page, 'after.jpg')).toBe(second)
  })

  it('THROWS, naming the count, on a URL whose escaping was not fully undone', async () => {
    // The whole point. An entity this helper does not know leaves the query split, and the result must
    // fail by name rather than reach a request that answers 400 and looks like a bad key.
    const url = await signedUrlFor('a.jpg')
    const page = `<img src="${url.replace('&X-Amz-Credential', '&unknown;X-Amz-Credential')}">`
    expect(() => extractSignedUrl(page)).toThrow(/5 of 6 X-Amz-\* parameters \(missing X-Amz-Credential\)/)
    expect(() => extractSignedUrl(page)).toThrow(/NOT a credential problem/)
  })

  it('says so plainly when the page has no signed URL at all', () => {
    // The shape of a deployment with S3 unset: the read path drops photo URLs rather than 500ing.
    expect(() => extractSignedUrl('<p>No photos</p>')).toThrow(/No signed storage URL/)
    expect(() => extractSignedUrl('<p>No photos</p>', 'after.jpg')).toThrow(/after\.jpg/)
  })
})
