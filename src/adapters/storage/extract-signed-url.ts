// PULLING A SIGNED STORAGE URL OUT OF A RENDERED PAGE (TURF-063), for smoke checks and scripts.
//
// THE TRAP THIS EXISTS TO CLOSE (handoff trap 18). A signed URL reaches the page escaped twice over:
// as `&amp;` in HTML attributes, and as `\u0026` inside the RSC flight payload's JSON strings. A
// naive extraction keeps only the first query parameter, and the storage host answers that with
// `400 InvalidArgument`, which looks exactly like a credential failure and is not. It caught its own
// author after being written down as a warning, which is why it is now a function, not a note.
//
// THE VALIDATION IS THE FEATURE. Every URL returned carries all six SigV4 query parameters, or the
// call throws naming what it found. A half-unescaped URL therefore fails HERE, by name, instead of
// as a 400 that sends someone off to rotate keys.
//
// Not a storage abstraction and not a fetcher: it reads text and returns strings. The caller decides
// what to request.

/** The six query parameters `presignGet` in `src/adapters/storage/s3.ts` writes. */
export const SIGV4_QUERY_PARAMS = [
  'X-Amz-Algorithm',
  'X-Amz-Credential',
  'X-Amz-Date',
  'X-Amz-Expires',
  'X-Amz-SignedHeaders',
  'X-Amz-Signature',
] as const

/**
 * Undo both escaping layers, HTML entities first.
 *
 * ORDER MATTERS: `&amp;` must go before anything that could produce a new `&`, or `&amp;amp;` would
 * collapse twice. The JSON layer is handled at both depths the flight payload uses: `\u0026` in a
 * string, and `\\u0026` in a string nested in a string.
 */
function unescapeLayers(text: string): string {
  return text
    .replaceAll('&amp;', '&')
    .replaceAll('&#38;', '&')
    .replace(/&#x26;/gi, '&')
    .replace(/\\{1,2}u0026/gi, '&')
    .replace(/\\{1,2}\//g, '/')
}

// A signature is the LAST parameter `presignGet` writes, so a match ends at its hex digest. Anything
// that would end a URL in HTML or JSON (whitespace, quotes, angle brackets, a backslash) stops it.
const SIGNED_URL = /https?:\/\/[^\s"'<>\\]+?X-Amz-Signature=[0-9a-f]+/gi

function sigV4ParamsPresent(url: string): readonly string[] {
  const params = new URL(url).searchParams
  return SIGV4_QUERY_PARAMS.filter((name) => params.has(name))
}

/**
 * Every signed URL in `html`, unescaped and validated, in document order and without repeats (the
 * same URL appears once in the DOM and again in the flight payload).
 *
 * @throws if any candidate lacks one of the six SigV4 parameters. The message names how many were
 *   found and which are missing, so an incomplete unescape is not mistaken for a credential failure.
 */
export function extractSignedUrls(html: string): readonly string[] {
  const found = new Set<string>()
  for (const match of unescapeLayers(html).matchAll(SIGNED_URL)) {
    const url = match[0]
    const present = sigV4ParamsPresent(url)
    if (present.length !== SIGV4_QUERY_PARAMS.length) {
      const missing = SIGV4_QUERY_PARAMS.filter((name) => !present.includes(name))
      throw new Error(
        `Found a signed URL with ${present.length} of ${SIGV4_QUERY_PARAMS.length} X-Amz-* ` +
          `parameters (missing ${missing.join(', ')}). The page's escaping was not fully undone; ` +
          'a request with this URL would return 400 InvalidArgument, which is NOT a credential ' +
          `problem. URL: ${url}`,
      )
    }
    found.add(url)
  }
  return [...found]
}

/**
 * The first signed URL in `html`, optionally the first whose object key contains `keyFragment`.
 *
 * @throws if there is none, or if the one found is incomplete (see `extractSignedUrls`).
 */
export function extractSignedUrl(html: string, keyFragment?: string): string {
  const urls = extractSignedUrls(html)
  const url =
    keyFragment === undefined
      ? urls[0]
      : urls.find((candidate) => new URL(candidate).pathname.includes(keyFragment))
  if (url === undefined) {
    throw new Error(
      keyFragment === undefined
        ? 'No signed storage URL found in the page. Is S3 configured on this deployment?'
        : `No signed storage URL whose key contains "${keyFragment}" was found in the page.`,
    )
  }
  return url
}
