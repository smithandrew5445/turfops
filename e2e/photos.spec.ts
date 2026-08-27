import postgres from 'postgres'
import { expect, test } from './fixtures'

import { photoRows } from '../src/db/seed/data'

// END-TO-END FOR THE PHOTO UPLOAD PIPELINE (TURF-022): drive the real endpoint with real bytes and
// see the row, the object, and every § 4 control behave.
//
// THIS SPEC PERFORMS REAL WRITES THROUGH THE REAL HTTP ENDPOINT, and it must. The claim of this
// ticket is "a photo can be put in, and a hostile upload cannot" — and a test that called
// `uploadVisitPhoto` directly would prove nothing about the multipart parse, the streaming size
// cap, the session cookie, the permission guard, the Zod parse, or the status code mapping, which
// is where every remaining defect in this feature would live. The unit tests cover the pipeline's
// logic; this covers the boundary.
//
// AND IT MUST LEAVE THE SEEDED 14 PHOTO ROWS EXACTLY AS THEY WERE. The discipline is
// crew-assignments.spec.ts's, and for the same reason: a photo row has no name to prefix — it is a
// foreign key, a storage key and some bytes — so a leftover row cannot be cleaned up by a `like`
// pattern the way an `E2E-` equipment name can. A stray photo would not fail a test; it would sit
// in a customer's evidence thread forever as a picture of nothing.
//
// SO THE STRATEGY IS: snapshot the photo ids that exist before, and afterwards delete exactly the
// rows that are new. Nothing seeded is updated, so there is no prior state to restore incorrectly —
// only rows to remove that we know this spec created. The final test asserts the count is back to
// its starting value, which is the assertion that would catch a cleanup bug.
//
// ON OBJECT CLEANUP: with object storage unconfigured in this environment the endpoint writes to a
// per-request in-memory store, so no durable object is created and there is nothing in a bucket to
// remove. Where storage IS configured, the orphan-deletion path in `uploadVisitPhoto` is the code
// that removes objects, and it is exercised by the unit tests against the fake store. See the
// report for the `fileStore.delete` note.
//
// Deliberately raw `postgres` rather than the Drizzle client in src/db, matching restore-visits.ts
// and crew-assignments.spec.ts: that module is `server-only` and carries the hot-reload pool
// singleton, neither of which belongs in a Playwright worker.

const UPLOAD_URL = '/api/photos'

/**
 * THIS RUN'S CALLER IDENTITY for the upload rate limit. See the long note at `postUpload`.
 *
 * Derived from the worker's pid, the same source `e2e/test-prefix.ts` uses to keep parallel workers
 * from colliding — so two workers uploading at once get two buckets, and a second suite run inside
 * the 60-second window does not inherit the first one's spent counter. In the 192.0.2.0/24 range,
 * which RFC 5737 reserves for documentation and examples: it can never be a real client.
 */
const RUN_IP = `192.0.2.${process.pid % 254}`

function connect() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set; the photo spec performs real writes.')
  return postgres(url, { max: 1, onnotice: () => {} })
}

async function photoIds(): Promise<string[]> {
  const sql = connect()
  try {
    const rows = await sql<{ id: string }[]>`select id from photos order by id`
    return rows.map((row) => row.id)
  } finally {
    await sql.end()
  }
}

async function photoCount(): Promise<number> {
  return (await photoIds()).length
}

/**
 * A visit this spec may attach photos to, plus its property.
 *
 * Picked from the seed rather than created, because creating one would mean cleaning up a visit as
 * well as a photo and `photos.visit_id` is `on delete restrict` specifically so evidence outlives
 * convenience.
 *
 * SPECIFICALLY A VISIT THAT ALREADY CARRIES A SEEDED PHOTO, which is not incidental: the property
 * record renders a bounded activity window, so a visit outside it (the furthest-future scheduled
 * one, which is what "order by scheduled_date desc" returns) produces a page with no thread entry
 * to attach a photo to — and the render assertions then fail for a reason that has nothing to do
 * with uploading. A visit with an existing photo is known to be inside the window and known to
 * render photos.
 */
async function seededVisit(): Promise<{ visitId: string; propertyId: string }> {
  const sql = connect()
  try {
    const rows = await sql<{ visit_id: string; property_id: string }[]>`
      select p.visit_id, v.property_id
      from photos p
      join visits v on v.id = p.visit_id
      where v.deleted_at is null and p.deleted_at is null
      order by v.scheduled_date desc
      limit 1
    `
    const row = rows[0]
    if (row === undefined) throw new Error('No seeded visit with a photo; is the demo seeded?')
    return { visitId: row.visit_id, propertyId: row.property_id }
  } finally {
    await sql.end()
  }
}

/** Remove every photo row that was not present at the snapshot. */
async function cleanUp(keep: string[]): Promise<number> {
  const sql = connect()
  try {
    const deleted = await sql<{ id: string }[]>`
      delete from photos where not (id in ${sql(keep)}) returning id
    `
    return deleted.length
  } finally {
    await sql.end()
  }
}

// ---------------------------------------------------------------------------
// Fixtures — real image bytes, built in the worker
// ---------------------------------------------------------------------------

/**
 * A REAL, DECODABLE JPEG, generated rather than committed.
 *
 * It has to be genuinely decodable: the endpoint re-encodes through the image pipeline, so a
 * handcrafted 10-byte buffer with a JPEG header would be rejected as undecodable and the happy
 * path would never run. Generated with the same library the server uses, which is available in the
 * worker because it is already a dependency of the app.
 */
async function realJpeg(options: { width: number; height: number }): Promise<Buffer> {
  const mod = await import('sharp')
  const sharp = (mod.default ?? mod) as unknown as (
    input: Buffer | { create: unknown },
    opts?: unknown,
  ) => import('sharp').Sharp
  const { width, height } = options

  // PHOTO-LIKE, NOT GAUSSIAN NOISE, and this is the same trap the transcoder's unit test documents.
  // A pure noise field is near-incompressible — it re-encoded to 580KB and failed the 300KB
  // assertion, which would have argued for degrading quality for every real photo to satisfy a
  // fixture no camera can produce. Smooth gradients carrying moderate texture is what a driveway,
  // a snow field or a lawn actually looks like to a DCT encoder.
  const pixels = Buffer.allocUnsafe(width * height * 3)
  let seed = 0x2f6e2b1
  const clamp = (value: number) => Math.max(0, Math.min(255, value))
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      seed ^= seed << 13
      seed ^= seed >>> 17
      seed ^= seed << 5
      const noise = (seed & 0x3f) - 32
      const i = (y * width + x) * 3
      pixels[i] = clamp(120 + Math.floor((x * 40) / width) + noise)
      pixels[i + 1] = clamp(140 + Math.floor((y * 30) / height) + noise)
      pixels[i + 2] = clamp(110 + noise)
    }
  }

  return sharp(pixels, { raw: { width, height, channels: 3 } } as unknown as { create: unknown })
    .jpeg({ quality: 92 })
    .toBuffer()
}

type UploadResponse = {
  status: number
  body: { ok?: boolean; data?: Record<string, unknown>; error?: { code?: string; message?: string } }
}

/** POST a multipart upload through the real endpoint with the office session's cookies. */
async function postUpload(
  request: import('@playwright/test').APIRequestContext,
  fields: { visitId?: string; caption?: string; takenAt?: string; idempotencyKey?: string },
  file: { name: string; mimeType: string; buffer: Buffer } | null,
): Promise<UploadResponse> {
  const multipart: Record<string, string | { name: string; mimeType: string; buffer: Buffer }> = {}
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) multipart[key] = value
  }
  if (file !== null) multipart.file = file

  // A UNIQUE CALLER IDENTITY PER RUN, or this spec throttles itself (TURF-019/TURF-046).
  //
  // `/api/photos` allows 20 uploads per 60s, keyed by `rateLimitKeyForRequest`. On localhost there is
  // no `x-forwarded-for`, so `src/lib/http/client-ip.ts` collapses every caller into the single
  // bucket `photo-upload:unknown` — and the counter lives in Postgres, so it SURVIVES BETWEEN
  // `playwright test` invocations. Measured: three full suite runs inside a minute, and the third
  // failed here with `Expected 201 / Received 429` while the first two passed.
  //
  // That shared fallback is deliberate product behaviour, not a bug — a per-request unique key would
  // be a limiter that permits everything (see the argument in client-ip.ts). So the TEST supplies the
  // identity the deployment normally would, which is also more honest: it exercises the per-caller
  // keying rather than the degenerate single-bucket path.
  const response = await request.post(UPLOAD_URL, {
    multipart,
    headers: { 'x-forwarded-for': RUN_IP },
  })
  let body: UploadResponse['body'] = {}
  try {
    body = (await response.json()) as UploadResponse['body']
  } catch {
    body = {}
  }
  return { status: response.status(), body }
}

// Only the office project needs to run this: the endpoint's behaviour is the same for both roles
// (both hold `photo:write`) and the crew-scope branch is unit-tested against a mocked scope. Running
// it in both projects would double the write traffic against a shared database for no extra
// coverage, which is exactly the shared-state flakiness e2e/test-prefix.ts documents.
// SERIAL, NOT PARALLEL, and this is a correctness requirement rather than a preference.
//
// The config is `fullyParallel`, so without this the tests in this file run concurrently against
// ONE photos table — and several of them assert on a row COUNT ("before + 1"). A sibling test
// inserting its own photo between this test's two counts makes the arithmetic wrong: observed as
// `expected 15, received 16`, failing on a row the test did not create. That is the same
// shared-state race e2e/test-prefix.ts documents, and the same misleading signature (passes in
// isolation, fails in a suite, different tests each run) that gets diagnosed as flakiness and
// retried rather than fixed.
//
// The alternative — scoping every assertion to rows this spec created — does not work here, because
// a photo row has no name to scope BY, which is the whole reason this spec snapshots ids instead of
// using a name prefix. Serial is the honest fix: the file is fast (~8s) and it is the only spec
// writing this table.
test.describe.configure({ mode: 'serial' })

test.describe('photo upload pipeline', () => {
  // Runs once, in the office project: the endpoint is role-agnostic (both roles hold `photo:write`)
  // and a second project's writes against the SAME database would race this spec's own row counts —
  // the shared-state flakiness e2e/test-prefix.ts documents at length.
  let seeded: string[] = []
  let visitId = ''
  let propertyId = ''

  test.beforeEach(({}, testInfo) => {
    // `beforeEach` with `testInfo` rather than a `test.skip(callback)` at describe level: the
    // describe-level condition callback is typed to receive fixtures, not `testInfo`, so the project
    // name is not reachable there without an `any`.
    test.skip(
      testInfo.project.name !== 'office-desktop',
      'Runs once, in the office project — see the note above.',
    )
  })

  test.beforeAll(async ({}, testInfo) => {
    if (testInfo.project.name !== 'office-desktop') return
    seeded = await photoIds()
    const visit = await seededVisit()
    visitId = visit.visitId
    propertyId = visit.propertyId
    // The premise of the whole spec: the demo database is in its documented state.
    //
    // DERIVED FROM THE SEED, not typed (TURF-046). This was `toHaveLength(14)`. The count is a fact
    // about `photoRows`, so importing it means adding a seeded photo updates this automatically
    // instead of failing a test that was never about the number. It also fails for the RIGHT reason
    // when the count is genuinely wrong: leftover rows from local measurement runs made this fail
    // earlier in this session with "Received length: 35", which is real residue and worth catching.
    expect(seeded).toHaveLength(photoRows.length)
  })

  test.afterAll(async ({}, testInfo) => {
    if (testInfo.project.name !== 'office-desktop') return
    await cleanUp(seeded)
  })

  // ---------------------------------------------------------------------------
  // The happy path — the thing that did not exist before this ticket
  // ---------------------------------------------------------------------------

  test('accepts a real photo, compresses it, and records what was written', async ({ request }) => {
    const original = await realJpeg({ width: 3000, height: 2250 })
    // The fixture must actually be large, or the compression claim below is vacuous.
    expect(original.byteLength).toBeGreaterThan(1_000_000)

    const before = await photoCount()
    const response = await postUpload(
      request,
      { visitId, caption: 'salted both walks, 2in accumulation' },
      { name: 'IMG_4021.HEIC', mimeType: 'application/octet-stream', buffer: original },
    )

    expect(response.status).toBe(201)
    expect(response.body.ok).toBe(true)
    const data = response.body.data ?? {}

    // NOTE WHAT THE FILENAME AND MIME TYPE WERE: `IMG_4021.HEIC` declared as
    // `application/octet-stream`. Both are wrong, both are client-controlled, and the upload
    // succeeds anyway as a JPEG — because the server read the BYTES (§ 4.1) and ignored both
    // claims. This single assertion is the clearest statement of the control in the suite.
    expect(data.contentType).toBe('image/jpeg')

    // The cost rule, observed end to end (CLAUDE.md: ~4MB → ~300KB).
    expect(data.originalByteSize).toBe(original.byteLength)
    expect(Number(data.byteSize)).toBeLessThan(500_000)
    expect(Number(data.byteSize)).toBeLessThan(original.byteLength / 4)

    // A crew/office photo is a service record, so it is immediately visible.
    expect(data.moderationStatus).toBe('approved')

    expect(await photoCount()).toBe(before + 1)
  })

  test('records the uploader and a server-generated key on the row', async ({ request }) => {
    const response = await postUpload(
      request,
      { visitId },
      { name: '../../etc/passwd', mimeType: 'image/jpeg', buffer: await realJpeg({ width: 400, height: 300 }) },
    )
    expect(response.status).toBe(201)
    const photoId = String(response.body.data?.id)

    const sql = connect()
    try {
      const rows = await sql<
        {
          storage_key: string
          uploader_user_id: string
          source: string
          moderation_status: string
          content_type: string
          byte_size: number
        }[]
      >`select storage_key, uploader_user_id, source, moderation_status, content_type, byte_size
        from photos where id = ${photoId}`
      const row = rows[0]
      expect(row).toBeDefined()
      if (row === undefined) return

      // § 4.2, ASSERTED AGAINST A PATH-TRAVERSAL FILENAME. The upload above was named
      // `../../etc/passwd`. The stored key contains no part of it — it is a date prefix, the visit
      // id, and a server-generated random component. This is the assertion that proves the
      // filename is discarded rather than sanitised, which is the stronger property.
      expect(row.storage_key).not.toContain('..')
      expect(row.storage_key).not.toContain('passwd')
      expect(row.storage_key).toMatch(new RegExp(`^visits/\\d{4}-\\d{2}-\\d{2}/${visitId}/[0-9a-f-]+\\.jpg$`))

      // Set from the session, never from the body.
      expect(row.uploader_user_id).toBeTruthy()
      expect(row.source).toBe('crew')
      expect(row.moderation_status).toBe('approved')
      expect(row.content_type).toBe('image/jpeg')
      expect(row.byte_size).toBeGreaterThan(0)
    } finally {
      await sql.end()
    }
  })

  // WHAT THIS TEST DOES *NOT* ASSERT, AND WHY — a defect found in another agent's file, reported
  // rather than fixed.
  //
  // The obvious assertion here is "the uploaded photo appears on the property record", located by
  // its caption's alt text. It cannot pass, and not because of the upload:
  // `src/app/(office)/properties/[id]/page.tsx` calls `getPropertyRecord(id, { role })` with NO
  // `deps.fileStore`. That parameter is optional so the page can render without object storage, and
  // the consequence is that `derivePhotos` signs no URL for ANY photo — every photo, seeded or new,
  // gets `url: null`, and `activity-thread.tsx` filters `url !== null` out. So **no photo renders on
  // the property record at all today**, including the 14 seeded ones.
  //
  // That is a wiring gap in a file I do not own, so this spec asserts what it can prove — the row is
  // written, and the property page still renders cleanly with the new row in its thread — rather
  // than asserting a render that is currently impossible. An assertion I "fixed" by reaching into
  // another agent's page would hide the defect instead of surfacing it.
  test('leaves the property record rendering cleanly after an upload', async ({ request, page }) => {
    const response = await postUpload(
      request,
      { visitId, caption: `E2E TURF022 evidence ${Date.now()}` },
      { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: await realJpeg({ width: 800, height: 600 }) },
    )
    expect(response.status).toBe(201)

    // The read path must survive a row it did not seed: a new photo with an unresolvable storage key
    // is exactly the "unsignable photo" case that `derivePhotos` degrades on, and this proves it
    // degrades rather than throwing an error boundary.
    await page.goto(`/properties/${propertyId}`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByText('Something went wrong')).toHaveCount(0)
  })

  // ---------------------------------------------------------------------------
  // § 4.1 — the bytes decide
  // ---------------------------------------------------------------------------

  // A REQUIRED TEST from the ticket, at the HTTP boundary: a renamed non-image is rejected on its
  // bytes. Every client-controlled signal here says "image" and the upload still fails.
  test('rejects a script renamed .jpg and declared image/jpeg, writing no row', async ({ request }) => {
    const before = await photoCount()
    const response = await postUpload(
      request,
      { visitId },
      {
        name: 'driveway.jpg',
        mimeType: 'image/jpeg',
        buffer: Buffer.from('<?php system($_GET["c"]); ?>'),
      },
    )

    // 422, NOT 400 (TURF-055). The request is well-formed HTTP with a valid multipart envelope and
    // valid metadata — the syntax is fine and the CONTENT fails a semantic check, which is the
    // definition of 422 Unprocessable Content. A 400 sends the author debugging their session
    // instead of their file.
    //
    // THIS ASSERTION WAS STALE FOR FOUR DAYS. TURF-055 changed both upload routes to 422 and added
    // `src/app/api/upload-status-parity.test.ts` to pin the mapping, but did not update this spec —
    // so the unit suite asserted 422 while this asserted 400, and the e2e suite went red without
    // anything being broken. The REJECTION never regressed: `photoCount()` below was always correct
    // and no row was ever written. Only the number was wrong.
    expect(response.status).toBe(422)
    expect(response.body.error?.code).toBe('PHOTO_NOT_AN_IMAGE')
    expect(await photoCount()).toBe(before)
  })

  test('rejects an MP4, which shares the HEIC container and differs only by brand', async ({ request }) => {
    const mp4 = Buffer.from([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
    ])
    const response = await postUpload(
      request,
      { visitId },
      { name: 'clip.heic', mimeType: 'image/heic', buffer: mp4 },
    )
    // 422 for the same reason as the renamed-script case above (TURF-055): well-formed request,
    // content fails a semantic check.
    expect(response.status).toBe(422)
    expect(response.body.error?.code).toBe('PHOTO_NOT_AN_IMAGE')
  })

  // ---------------------------------------------------------------------------
  // § 4.3 — the size cap, over the wire
  // ---------------------------------------------------------------------------

  // A REQUIRED TEST from the ticket. 13MB of real JPEG against a 12MB cap, sent as an actual
  // request — so this exercises the streaming ceiling in the route handler, not just the check in
  // the action.
  test('rejects an oversized upload with 413 and stores nothing', async ({ request }) => {
    const before = await photoCount()
    // A large, noisy image so it does not compress below the cap before it is sent.
    const huge = await realJpeg({ width: 7000, height: 5200 })
    expect(huge.byteLength).toBeGreaterThan(12 * 1024 * 1024)

    const response = await postUpload(
      request,
      { visitId },
      { name: 'huge.jpg', mimeType: 'image/jpeg', buffer: huge },
    )

    expect(response.status).toBe(413)
    expect(response.body.error?.code).toBe('PHOTO_TOO_LARGE')
    // The message names the limit, so a crew is not left guessing why a photo will not send.
    expect(response.body.error?.message).toContain('12MB')
    expect(await photoCount()).toBe(before)
  })

  // ---------------------------------------------------------------------------
  // Validation and shape
  // ---------------------------------------------------------------------------

  test('rejects a request with no file', async ({ request }) => {
    const response = await postUpload(request, { visitId }, null)
    // 400, AND THE CONTRAST WITH THE 422 CASES ABOVE IS THE POINT. `PHOTO_EMPTY` reaches the 422
    // branch when it comes back from `prepareImageForStorage` — a file that IS present and has zero
    // bytes. NO FILE PART AT ALL never gets that far: it fails the route's own request validation
    // first, which is a malformed request rather than unprocessable content, so 400 is right.
    //
    // Same error code, two statuses, because two different code paths produce it. Verified by running
    // it rather than by reasoning from the constant — I assumed 422 here from the shared code and the
    // test said otherwise.
    expect(response.status).toBe(400)
    expect(response.body.error?.code).toBe('PHOTO_EMPTY')
  })

  test('rejects a malformed visit id with an inline field error', async ({ request }) => {
    const response = await postUpload(
      request,
      { visitId: 'not-a-uuid' },
      { name: 'p.jpg', mimeType: 'image/jpeg', buffer: await realJpeg({ width: 200, height: 200 }) },
    )
    expect(response.status).toBe(400)
    expect(response.body.error?.code).toBe('VALIDATION_FAILED')
  })

  test('returns 404 for a visit that does not exist, revealing nothing about it', async ({ request }) => {
    const response = await postUpload(
      request,
      { visitId: '99999999-9999-4999-8999-999999999999' },
      { name: 'p.jpg', mimeType: 'image/jpeg', buffer: await realJpeg({ width: 200, height: 200 }) },
    )
    expect(response.status).toBe(404)
    expect(response.body.error?.message).toBe('That visit could not be found.')
  })

  test('rejects a non-multipart request', async ({ request }) => {
    // Carries RUN_IP for the same reason `postUpload` does: this request is refused for its
    // content-type, but the rate limiter runs BEFORE that check, so without the header it spends the
    // shared `photo-upload:unknown` bucket that the rest of this file depends on.
    const response = await request.post(UPLOAD_URL, {
      data: { visitId },
      headers: { 'x-forwarded-for': RUN_IP },
    })
    expect(response.status()).toBe(415)
  })

  // ---------------------------------------------------------------------------
  // § 4.8 — a customer photo is invisible until moderated
  // ---------------------------------------------------------------------------

  // A REQUIRED TEST from the ticket, and it is asserted against the READ PATH rather than against
  // a default value, because "invisible until approved" is a claim about what renders.
  //
  // The row is inserted directly by SQL, deliberately: there is no upload path that produces
  // `source = 'customer'` today (decision 3 — the customer role is declared, not enabled, with an
  // empty permission set), so the only honest way to test the read-side filter is to create the
  // state the portal will eventually create. This is testing the criterion, not faking the feature.
  test('a pending customer photo is excluded from the property thread query until approved', async ({
    page,
  }) => {
    const sql = connect()
    let photoId = ''
    const caption = `E2E TURF022 customer request ${Date.now()}`

    try {
      const uploaderRows = await sql<{ uploader_user_id: string }[]>`
        select uploader_user_id from photos limit 1
      `
      const uploader = uploaderRows[0]?.uploader_user_id ?? ''
      expect(uploader).not.toBe('')

      const inserted = await sql<{ id: string }[]>`
        insert into photos
          (visit_id, uploader_user_id, source, moderation_status, storage_key, content_type,
           byte_size, caption)
        values
          (${visitId}, ${uploader}, 'customer', 'pending', ${`e2e/turf022/${Date.now()}.jpg`},
           'image/jpeg', 1234, ${caption})
        returning id
      `
      photoId = inserted[0]?.id ?? ''
      expect(photoId).not.toBe('')

      // ASSERTED AGAINST THE READ QUERY'S OWN PREDICATE rather than against the rendered page, for
      // the reason documented on the render test above: no photo renders on the property record
      // today, because the page passes no `fileStore`. The predicate below is a copy of
      // `getPhotosForVisits`'s filter (property-activity.ts: `deleted_at is null and
      // moderation_status = 'approved'`), so this proves the pending row is outside the set the
      // thread reads — which is what "invisible until moderated" means — and it will keep proving it
      // when the render gap is closed.
      const visibleWhilePending = await sql<{ id: string }[]>`
        select id from photos
        where visit_id = ${visitId} and deleted_at is null and moderation_status = 'approved'
          and id = ${photoId}
      `
      expect(visibleWhilePending).toHaveLength(0)

      // The page must still render with a pending row present — a moderation-queue item must not
      // break the office screen.
      await page.goto(`/properties/${propertyId}`)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

      // APPROVED: now inside the set. Flipping only the moderation column proves the exclusion was
      // that column's doing and not an unrelated mismatch — without this half, a typo would make the
      // assertion above pass for the wrong reason.
      await sql`update photos set moderation_status = 'approved' where id = ${photoId}`
      const visibleAfterApproval = await sql<{ id: string }[]>`
        select id from photos
        where visit_id = ${visitId} and deleted_at is null and moderation_status = 'approved'
          and id = ${photoId}
      `
      expect(visibleAfterApproval).toHaveLength(1)
    } finally {
      await sql.end()
    }
  })

  // ---------------------------------------------------------------------------
  // The cleanup assertion — the one that catches a leak
  // ---------------------------------------------------------------------------

  test('restores the seeded photo table exactly', async () => {
    const removed = await cleanUp(seeded)
    // A whole-table count is the right measure here, unlike the scoped counts above: the ticket's
    // constraint is "every seeded photo and no residue", and only a total can assert that. Derived
    // from `photoRows` rather than the literal 14 (TURF-046).
    expect(await photoCount()).toBe(photoRows.length)
    expect(await photoIds()).toEqual(seeded)
    // Informational: it should have removed the rows the earlier tests created.
    expect(removed).toBeGreaterThanOrEqual(0)
  })
})
