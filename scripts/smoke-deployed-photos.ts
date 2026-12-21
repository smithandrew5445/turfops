// POST-DEPLOY SMOKE CHECK: DOES A SEEDED PHOTO ACTUALLY LOAD? (TURF-061)
//
//   npm run smoke:photos                                  # the live demo
//   npm run smoke:photos -- https://<another deployment>  # any deployment
//
// WHY THIS EXISTS. TURF-044 was verified green on 2026-08-23. Two days later all 14 seeded photos were
// broken in production, because the bucket had been repointed at an empty one, and nothing failed.
// Verification is a point-in-time artifact. This re-asks the question against the DEPLOYED app.
//
// IT READS NO `.env`, deliberately, and it is run without `--env-file`. Local credentials point at a
// different bucket from production, and that difference is the entire bug class. Everything here goes
// through the deployment's own HTTP surface: sign in as the public demo office account, find a page
// that renders a signed photo URL, fetch that URL, expect `200 image/*`.
//
// IT FINDS A PHOTO BY WALKING THE PROPERTY LIST, not by a seeded id. The deployed seed can lag `main`
// (ids are derived from seed keys, and keys change), and a check that 404s on a property id because
// the deploy is a week behind would be failing for the wrong reason.
//
// Exit code 0 only when a photo loaded. Anything else is non-zero, with the reason printed.

import { DEMO_OFFICE_EMAIL, DEMO_OFFICE_PASSWORD } from '@/db/seed/accounts'
import { extractSignedUrls } from '@/adapters/storage/extract-signed-url'

const DEFAULT_BASE_URL = 'https://turfops-mu.vercel.app'
/** Enough to get past properties with no photos without crawling the whole book. */
const MAX_PROPERTY_PAGES = 20

function fail(message: string): never {
  console.error(`\nSMOKE: FAIL — ${message}`)
  process.exit(1)
}

async function signIn(baseUrl: string): Promise<string> {
  const response = await fetch(new URL('/api/auth/sign-in/email', baseUrl), {
    method: 'POST',
    // Better Auth compares Origin to its own; a same-origin header is what a browser would send.
    headers: { 'content-type': 'application/json', origin: new URL(baseUrl).origin },
    body: JSON.stringify({ email: DEMO_OFFICE_EMAIL, password: DEMO_OFFICE_PASSWORD }),
    redirect: 'manual',
  })
  if (response.status === 429) {
    fail('sign-in was rate limited (3 per 10 s per IP). Wait ten seconds and run it again.')
  }
  if (response.status === 403) {
    fail(
      `sign-in returned HTTP 403: the origin check refused ${new URL(baseUrl).origin}. The ` +
        "deployment's AUTH_URL must be the same origin this check is pointed at.",
    )
  }
  if (!response.ok) {
    fail(`sign-in returned HTTP ${response.status}. Is the demo database seeded and reachable?`)
  }
  const cookies = response.headers.getSetCookie().map((cookie) => cookie.split(';')[0])
  if (cookies.length === 0) fail('sign-in succeeded but set no session cookie.')
  return cookies.join('; ')
}

async function getHtml(url: URL, cookie: string): Promise<string> {
  const response = await fetch(url, { headers: { cookie }, redirect: 'manual' })
  if (response.status !== 200) {
    fail(`${url.pathname} returned HTTP ${response.status}${response.headers.get('location') ? ` → ${response.headers.get('location')}` : ''}.`)
  }
  return response.text()
}

async function main(): Promise<void> {
  const baseUrl = process.argv[2] ?? process.env.SMOKE_BASE_URL ?? DEFAULT_BASE_URL
  console.log(`Smoke check: seeded photos on ${baseUrl}`)

  const cookie = await signIn(baseUrl)
  console.log('  signed in as the demo office account')

  const list = await getHtml(new URL('/properties', baseUrl), cookie)
  const propertyPaths = [
    ...new Set(list.match(/\/properties\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=["?#])/g) ?? []),
  ]
  if (propertyPaths.length === 0) fail('the property list links to no properties. Is the demo seeded?')
  console.log(`  ${propertyPaths.length} properties listed`)

  for (const path of propertyPaths.slice(0, MAX_PROPERTY_PAGES)) {
    // Throws, naming the missing parameters, if a URL comes back half-unescaped (TURF-063).
    const urls = extractSignedUrls(await getHtml(new URL(path, baseUrl), cookie))
    const url = urls[0]
    if (url === undefined) continue

    const object = new URL(url)
    console.log(`  ${path} renders ${urls.length} signed URL(s); fetching ${object.pathname}`)
    const response = await fetch(url)
    const contentType = response.headers.get('content-type') ?? ''
    if (response.status !== 200 || !contentType.startsWith('image/')) {
      const body = (await response.text()).slice(0, 300)
      fail(
        `the photo returned HTTP ${response.status} ${contentType}. A NoSuchKey here means the ` +
          `bucket the deployment points at does not hold the seeded objects (TURF-044).\n${body}`,
      )
    }
    const bytes = (await response.arrayBuffer()).byteLength
    console.log(`\nSMOKE: PASS — 200 ${contentType}, ${bytes.toLocaleString()} bytes`)
    return
  }

  fail(
    `none of the first ${Math.min(propertyPaths.length, MAX_PROPERTY_PAGES)} property pages render a ` +
      'signed photo URL. Either S3 is unset on the deployment (the read path drops photo URLs ' +
      'rather than erroring), or the photo rows were not seeded.',
  )
}

main().catch((error: unknown) => fail(error instanceof Error ? error.message : String(error)))
