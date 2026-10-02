import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createFakeFileStore } from '@/adapters/storage/fake'
import { createFakeTranscoder } from '@/adapters/storage/fake-transcoder'
import { TRANSCODE_ERROR_CODES } from '@/adapters/storage/transcoder'
import type { Session } from '@/lib/auth'

// SERVER-SIDE TESTS FOR THE UPLOAD PIPELINE (TURF-022).
//
// The ticket names four required tests — an oversized file is rejected, a renamed non-image is
// rejected ON ITS BYTES, a 4MB input lands near 300KB, and a customer upload is invisible until
// approved. The compression one lives in sharp-transcoder.test.ts (it needs a real encoder; a fake
// asserting its own ratio would be a test of arithmetic written in the test). The rest are here,
// plus the authorization tests, which are not optional: this is a public endpoint (ADR-0002).
//
// WHY THE DATABASE IS MOCKED — same reasoning as crew-assignments.test.ts. There is no Postgres in
// this environment and the default session provider denies everything, so nothing reaches a real
// query. The mock records WHICH statements an action issues and with what values, which is exactly
// what "uploader_user_id comes from the session, not the body" is an assertion about.
//
// THE FILE STORE AND THE TRANSCODER ARE THE REAL FAKES from src/adapters, not vi.fn()s. That
// matters for the orphan test: `fakeStore.keys` is an observation of what is actually stored, so
// "a failed insert leaves no object" is asserted against the store's contents rather than against
// a mock's call log. Asserting a mock was called proves nothing (docs/standards.md § Testing).

type Recorded = { kind: string; values?: unknown }

const recorded: Recorded[] = []
let selectQueue: unknown[][] = []
let returningQueue: unknown[][] = []
let insertThrows: unknown = null

function nextSelect(): unknown[] {
  return selectQueue.shift() ?? []
}

function selectBuilder(): Record<string, unknown> {
  const builder: Record<string, unknown> = {}
  for (const method of ['from', 'leftJoin', 'where', 'orderBy', 'limit', 'groupBy']) {
    builder[method] = () => builder
  }
  builder.then = (resolve: (rows: unknown[]) => unknown) =>
    Promise.resolve(nextSelect()).then(resolve)
  return builder
}

function makeClient() {
  return {
    select: () => {
      recorded.push({ kind: 'select' })
      return selectBuilder()
    },
    insert: () => ({
      values: (values: unknown) => {
        recorded.push({ kind: 'insert', values })
        if (insertThrows !== null) {
          const toThrow = insertThrows
          insertThrows = null
          return { returning: () => Promise.reject(toThrow) }
        }
        return { returning: () => Promise.resolve(returningQueue.shift() ?? [insertedRow()]) }
      },
    }),
  }
}

vi.mock('@/db/client', () => ({ db: makeClient() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const { resetSessionProvider, setSessionProvider } = await import('@/auth/session-provider')
const { uploadVisitPhoto } = await import('./photos')
const {
  MAX_PHOTOS_PER_VISIT,
  MAX_UPLOAD_BYTES,
  PHOTO_SOURCE_BY_ROLE,
  PHOTO_UPLOAD_ERROR_CODES,
  moderationStatusFor,
} = await import('./photos.schema')

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const VISIT_ID = '11111111-1111-4111-8111-111111111111'
const PHOTO_ID = '22222222-2222-4222-8222-222222222222'
const OFFICE_USER_ID = '33333333-3333-4333-8333-333333333333'
const CREW_USER_ID = '44444444-4444-4444-8444-444444444444'
const FIXED_RANDOM_ID = 'abcdef0123456789'

function insertedRow(overrides: Record<string, unknown> = {}) {
  return {
    id: PHOTO_ID,
    visitId: VISIT_ID,
    byteSize: 10,
    contentType: 'image/jpeg',
    takenAt: null,
    moderationStatus: 'approved',
    ...overrides,
  }
}

function officeSession(): Session {
  return {
    userId: OFFICE_USER_ID,
    email: 'owner@example.com',
    name: 'Owner',
    role: 'office',
    assignedCrew: null,
    expiresAt: new Date(Date.now() + 86_400_000),
  }
}

function crewSession(): Session {
  return {
    userId: CREW_USER_ID,
    email: 'crew@example.com',
    name: 'Crew A Lead',
    role: 'crew',
    assignedCrew: 'Crew A',
    expiresAt: new Date(Date.now() + 86_400_000),
  }
}

function signIn(session: Session): void {
  setSessionProvider({
    async getSession() {
      return session
    },
  })
}

/** A buffer that really is a JPEG, as far as the sniffer is concerned. */
function jpegBytes(size = 4096): Uint8Array {
  const bytes = new Uint8Array(size)
  bytes.set([0xff, 0xd8, 0xff, 0xe0], 0)
  return bytes
}

let fakeStore: ReturnType<typeof createFakeFileStore>
let fakeTranscoder: ReturnType<typeof createFakeTranscoder>

function deps() {
  return { fileStore: fakeStore, transcoder: fakeTranscoder, randomId: () => FIXED_RANDOM_ID }
}

function upload(input: Record<string, unknown>, bytes = jpegBytes()) {
  return uploadVisitPhoto(
    { visitId: VISIT_ID, caption: null, takenAt: null, idempotencyKey: null, ...input },
    { bytes, declaredByteSize: bytes.byteLength },
    deps(),
  )
}

/**
 * Queue the selects one successful upload performs, in order.
 *
 * THE VISIT CHECK RUNS TWICE BY DESIGN: once up front, before any bytes are buffered or any storage
 * call is made, and again inside `insertVisitPhoto` at insert time. The second closes the window in
 * which another request soft-deletes the visit between the check and the write, so the duplication is
 * the feature and the test queues for it.
 *
 * THE PHOTO-COUNT CHECK ALSO RUNS TWICE, and for the same shape of reason (TURF-051): the action counts
 * before paying for a transcode, and `insertVisitPhoto` counts again because a concurrent upload can
 * take the last slot in between. So the order is: authorize, count, authorize, count.
 *
 * `photoCount` defaults to 0 — an empty visit, which is what almost every test wants. A test exercising
 * the ceiling passes a number at or above `MAX_PHOTOS_PER_VISIT`.
 */
function visitIsWritable(photoCount = 0): void {
  selectQueue.push(
    [{ id: VISIT_ID }],
    [{ total: photoCount }],
    [{ id: VISIT_ID }],
    [{ total: photoCount }],
  )
}

function visitIsNotWritable(): void {
  selectQueue.push([])
}

function insertValues(): Record<string, unknown> | undefined {
  const entry = recorded.find((r) => r.kind === 'insert')
  return entry?.values as Record<string, unknown> | undefined
}

beforeEach(() => {
  recorded.length = 0
  selectQueue = []
  returningQueue = []
  insertThrows = null
  fakeStore = createFakeFileStore()
  fakeTranscoder = createFakeTranscoder()
  resetSessionProvider()
})

afterEach(() => {
  resetSessionProvider()
})

// ---------------------------------------------------------------------------
// 1. Authorization — the endpoint, not the button
// ---------------------------------------------------------------------------

describe('uploadVisitPhoto authorization', () => {
  // The default provider denies everything, so this test fails if `requirePermission` is removed:
  // an unguarded action would proceed to the mocked database and return something other than a
  // denial.
  it('denies an unauthenticated caller', async () => {
    const result = await upload({})
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(['UNAUTHENTICATED', 'FORBIDDEN']).toContain(result.error.code)
  })

  it('stores nothing and writes no row when denied', async () => {
    await upload({})
    // THE ORDER CLAIM: authorization is the FIRST statement, so a denied call must not have
    // touched storage, the transcoder, or the database. If the guard moved below the size check or
    // the parse, one of these would be non-empty.
    expect(fakeStore.keys).toEqual([])
    expect(fakeTranscoder.calls).toEqual([])
    expect(recorded).toEqual([])
  })

  it('allows office and crew, which both hold photo:write', async () => {
    for (const session of [officeSession(), crewSession()]) {
      recorded.length = 0
      fakeStore = createFakeFileStore()
      signIn(session)
      visitIsWritable()
      const result = await upload({})
      expect(result.ok).toBe(true)
    }
  })

  // `photo:write` says "this role may upload"; it says nothing about WHICH visit. Without the
  // per-row check, a crew tablet could POST a photo onto any visit id it guessed — attaching
  // liability evidence to the wrong job, which is worse than rejecting the upload.
  it('rejects a visit the caller may not attach to, without storing anything', async () => {
    signIn(crewSession())
    visitIsNotWritable()
    const result = await upload({})
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('PHOTO_VISIT_NOT_FOUND')
    // The message must not distinguish "does not exist" from "not yours" — a distinguishable
    // answer lets a tablet enumerate visit ids.
    expect(result.error.message).toBe('That visit could not be found.')
  })
})

// ---------------------------------------------------------------------------
// 2. § 4.3 — the size cap
// ---------------------------------------------------------------------------

describe('size cap', () => {
  // A REQUIRED TEST from the ticket.
  it('rejects an oversized file and names the limit', async () => {
    signIn(officeSession())
    const oversized = jpegBytes(MAX_UPLOAD_BYTES + 1)
    const result = await uploadVisitPhoto(
      { visitId: VISIT_ID, caption: null, takenAt: null, idempotencyKey: null },
      { bytes: oversized, declaredByteSize: oversized.byteLength },
      deps(),
    )
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(PHOTO_UPLOAD_ERROR_CODES.tooLarge)
    // A vague "file too large" on a field device leads to repeated attempts with the same photo.
    expect(result.error.message).toContain('12MB')
  })

  // The declared size is a header and a header is a claim. A lying `Content-Length` must not get
  // past the cap by understating the body.
  it('rejects a body that exceeds the cap even when the declared size understates it', async () => {
    signIn(officeSession())
    visitIsWritable()
    const oversized = jpegBytes(MAX_UPLOAD_BYTES + 1)
    const result = await uploadVisitPhoto(
      { visitId: VISIT_ID, caption: null, takenAt: null, idempotencyKey: null },
      { bytes: oversized, declaredByteSize: 1024 },
      deps(),
    )
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(PHOTO_UPLOAD_ERROR_CODES.tooLarge)
    expect(fakeStore.keys).toEqual([])
  })

  it('rejects an empty file', async () => {
    signIn(officeSession())
    visitIsWritable()
    const result = await upload({}, new Uint8Array(0))
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(PHOTO_UPLOAD_ERROR_CODES.empty)
  })

  it('rejects an oversized file before the transcoder is invoked', async () => {
    signIn(officeSession())
    const oversized = jpegBytes(MAX_UPLOAD_BYTES + 1)
    await uploadVisitPhoto(
      { visitId: VISIT_ID, caption: null, takenAt: null, idempotencyKey: null },
      { bytes: oversized, declaredByteSize: oversized.byteLength },
      deps(),
    )
    // Decoding an oversized image before rejecting it would make the cap useless as a DoS control.
    expect(fakeTranscoder.calls).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// 3. § 4.1 — the bytes decide, not the name or the header
// ---------------------------------------------------------------------------

describe('content-type sniffing', () => {
  // A REQUIRED TEST from the ticket, and the central security claim of the feature. Note that the
  // action has NO parameter for a declared content type or a filename — so this test cannot even
  // express "declare it as an image", which is the strongest form of the control: there is no
  // value to trust because there is no value.
  it('rejects a renamed non-image on its bytes', async () => {
    signIn(officeSession())
    visitIsWritable()
    const script = new TextEncoder().encode('<?php system($_GET["c"]); ?>')
    const result = await upload({}, script)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(PHOTO_UPLOAD_ERROR_CODES.notAnImage)
    // Nothing stored, nothing decoded, no row.
    expect(fakeStore.keys).toEqual([])
    expect(fakeTranscoder.calls).toEqual([])
    expect(recorded.filter((r) => r.kind === 'insert')).toEqual([])
  })

  it('rejects a PDF and an MP4, which are not on the allow-list', async () => {
    signIn(officeSession())
    const pdf = new TextEncoder().encode('%PDF-1.7 ...')
    const mp4 = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
    ])
    for (const bytes of [pdf, mp4]) {
      visitIsWritable()
      const result = await upload({}, bytes)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.error.code).toBe(PHOTO_UPLOAD_ERROR_CODES.notAnImage)
    }
  })

  it('records the content type we WROTE, not the type that came in', async () => {
    signIn(officeSession())
    visitIsWritable()
    // A PNG in; the transcoder always emits JPEG.
    const png = new Uint8Array(64)
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
    await upload({}, png)
    expect(insertValues()?.contentType).toBe('image/jpeg')
  })
})

// ---------------------------------------------------------------------------
// 4. § 4.2 — server-generated keys
// ---------------------------------------------------------------------------

describe('storage keys', () => {
  it('generates the key server-side, from the sniffed type', async () => {
    signIn(officeSession())
    visitIsWritable()
    await upload({ takenAt: '2026-01-14T06:12:03.000Z' })
    // Date-prefixed, visit-scoped, random component, extension from the OUTPUT type. No part of it
    // comes from the client except the visit id, which was authorized.
    expect(fakeStore.keys).toEqual([`visits/2026-01-14/${VISIT_ID}/${FIXED_RANDOM_ID}.jpg`])
  })

  it('records the key it actually wrote on the row', async () => {
    signIn(officeSession())
    visitIsWritable()
    await upload({})
    expect(insertValues()?.storageKey).toBe(fakeStore.keys[0])
  })
})

// ---------------------------------------------------------------------------
// 5. Session-derived fields
// ---------------------------------------------------------------------------

describe('uploader, source and moderation come from the session', () => {
  // "Who took this" is the first question in a liability dispute (schema comment). A forgeable
  // answer is worse than none, because it is believed.
  it('sets uploader_user_id from the session and ignores a body attempt to set it', async () => {
    signIn(crewSession())
    visitIsWritable()
    await upload({ uploaderUserId: OFFICE_USER_ID, source: 'customer', moderationStatus: 'approved' })
    const values = insertValues()
    expect(values?.uploaderUserId).toBe(CREW_USER_ID)
    // The body's `source: 'customer'` is not merely rejected, it is unread — the schema has no such
    // field, so a hostile body cannot reach the moderation default.
    expect(values?.source).toBe('crew')
    expect(values?.moderationStatus).toBe('approved')
  })

  it('lands a crew photo approved, because it is a service record', async () => {
    expect(PHOTO_SOURCE_BY_ROLE.crew).toBe('crew')
    expect(PHOTO_SOURCE_BY_ROLE.office).toBe('crew')
    expect(moderationStatusFor('crew')).toBe('approved')
  })

  // A REQUIRED TEST from the ticket, stated at the level this ticket actually implements: the
  // POLICY. There is no code path that can produce a `customer` photo today, because the
  // `customer` ROLE is declared and not enabled with an empty permission set — so this asserts the
  // mapping that the portal will switch on, and the read-path invisibility is asserted in e2e
  // against a real pending row.
  it('maps a customer-sourced photo to pending, so it is invisible until moderated', async () => {
    expect(PHOTO_SOURCE_BY_ROLE.customer).toBe('customer')
    expect(moderationStatusFor('customer')).toBe('pending')
  })
})

// ---------------------------------------------------------------------------
// 6. § 4.4 / § 4.5 — re-encode is mandatory, EXIF is handled
// ---------------------------------------------------------------------------

describe('re-encoding', () => {
  it('stores the re-encoded bytes, not the uploaded bytes', async () => {
    signIn(officeSession())
    visitIsWritable()
    const output = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02, 0x03])
    fakeTranscoder.emitNext(output)
    const original = jpegBytes(8192)

    const result = await upload({}, original)
    expect(result.ok).toBe(true)
    const stored = await fakeStore.get(fakeStore.keys[0] ?? '')
    expect(stored.ok).toBe(true)
    if (!stored.ok) return
    expect([...stored.data.body]).toEqual([...output])
  })

  // The ticket's criterion, verbatim: the derived byte_size comes from what was actually written,
  // not from what was claimed. It is what makes the ~300KB target auditable in SQL.
  it('derives byte_size from the bytes written, not from the input', async () => {
    signIn(officeSession())
    visitIsWritable()
    fakeTranscoder.emitNext(new Uint8Array(300))
    const result = await upload({}, jpegBytes(9000))
    expect(insertValues()?.byteSize).toBe(300)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    // Both numbers are reported back, so a UI can show "9KB → 300B" and the compression is visible
    // rather than asserted.
    expect(result.data.originalByteSize).toBe(9000)
  })

  // DECISION 2, ASSERTED. A best-effort re-encode would store the raw attacker bytes here.
  it('FAILS CLOSED when the image pipeline is unavailable, storing nothing', async () => {
    signIn(officeSession())
    visitIsWritable()
    fakeTranscoder.setUnavailable(true)

    const result = await upload({})
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(TRANSCODE_ERROR_CODES.unavailable)
    // The original bytes are NOT stored as a fallback. This is the assertion that makes § 4.4 a
    // control rather than a preference.
    expect(fakeStore.keys).toEqual([])
    expect(recorded.filter((r) => r.kind === 'insert')).toEqual([])
    // And the message must never suggest the photo was saved — a crew who believes it saved and
    // finds it did not is the worst outcome.
    expect(result.error.message).toContain('not saved')
  })

  // The two failure modes need OPPOSITE behaviour from a field client: one means retake, the other
  // means keep the photo and retry. Collapsing them is what makes a crew delete their only copy.
  it('distinguishes an undecodable file from a broken pipeline', async () => {
    signIn(officeSession())
    visitIsWritable()
    fakeTranscoder.failNextWith(TRANSCODE_ERROR_CODES.undecodable)
    const result = await upload({})
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(TRANSCODE_ERROR_CODES.undecodable)
    expect(result.error.message).toContain('retake')
  })

  // § 4.5's preserve half. `taken_at` is the liability timestamp, and EXIF from the file itself
  // outranks a client-supplied value.
  it('prefers the EXIF capture time over the client-supplied one', async () => {
    signIn(officeSession())
    visitIsWritable()
    await upload(
      // A recent client-supplied time, deliberately: '2020-...' would be rejected by the schema's
      // own 2-year backdate bound before the EXIF precedence could be observed at all.
      { takenAt: '2026-08-01T00:00:00.000Z' },
      jpegWithExifDate('2026:01:14 06:12:03'),
    )
    const takenAt = insertValues()?.takenAt as Date
    // 06:12 Central in January is 12:12 UTC — NOT 06:12 UTC, which is what reading the EXIF string
    // as UTC would give and which would put a 6am snow photo at midnight.
    expect(takenAt.toISOString()).toBe('2026-01-14T12:12:03.000Z')
  })

  it('falls back to the client capture time when there is no EXIF', async () => {
    signIn(officeSession())
    visitIsWritable()
    await upload({ takenAt: '2026-02-02T12:00:00.000Z' })
    const takenAt = insertValues()?.takenAt as Date
    expect(takenAt.toISOString()).toBe('2026-02-02T12:00:00.000Z')
  })

  it('leaves taken_at null when neither is available, rather than guessing', async () => {
    signIn(officeSession())
    visitIsWritable()
    await upload({})
    // Substituting the upload time would be a false claim about when the work happened.
    expect(insertValues()?.takenAt).toBeNull()
  })

  it('rejects a capture time in the future', async () => {
    signIn(officeSession())
    const future = new Date(Date.now() + 7 * 86_400_000).toISOString()
    const result = await upload({ takenAt: future })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(PHOTO_UPLOAD_ERROR_CODES.validationFailed)
    expect(result.error.fields?.takenAt).toContain('future')
  })
})

// ---------------------------------------------------------------------------
// 7. No orphans — the ticket's criterion
// ---------------------------------------------------------------------------

describe('orphan avoidance', () => {
  // The FIRST production use of `fileStore.delete` in this codebase: it was implemented in both
  // adapters and called only from fake.test.ts, so until now nothing could remove a stored object.
  it('deletes the stored object when the row insert fails', async () => {
    signIn(officeSession())
    visitIsWritable()
    // A THROWN error, which is how a real constraint violation arrives — `photos` carries five
    // CHECK constraints and a foreign key. THIS TEST FOUND A REAL BUG: the cleanup lived only on
    // the `!ok` branch, so a throw propagated past it and orphaned the object in the bucket
    // permanently. `insertVisitPhoto` now converts it to a Result so the delete runs.
    insertThrows = new Error('constraint violation')

    const result = await upload({})
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('PHOTO_INSERT_FAILED')
    // A postgres error text carries constraint names and column values.
    expect(result.error.message).not.toContain('constraint violation')
    // Asserted against the store's actual contents, not against a mock call log.
    expect(fakeStore.keys).toEqual([])
  })

  it('writes no row when the object store fails, so nothing renders a broken image', async () => {
    signIn(officeSession())
    visitIsWritable()
    fakeStore.failNextWith('STORAGE_UNAVAILABLE')

    const result = await upload({})
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(PHOTO_UPLOAD_ERROR_CODES.storageUnavailable)
    expect(recorded.filter((r) => r.kind === 'insert')).toEqual([])
    // ADR-0003 § 3: a failed field write is an expected outcome on one bar of signal, and the crew
    // must be told to keep the photo.
    expect(result.error.message).toContain('try again')
  })

  it('deletes the object when the insert returns no row', async () => {
    signIn(officeSession())
    visitIsWritable()
    returningQueue.push([])
    const result = await upload({})
    expect(result.ok).toBe(false)
    expect(fakeStore.keys).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// 8. Idempotency — a crew on one bar taps Upload twice
// ---------------------------------------------------------------------------

describe('idempotency', () => {
  it('returns the earlier photo instead of writing a second row and a second object', async () => {
    signIn(officeSession())
    // ORDER MATTERS AND IS THE POINT: visit authorization FIRST (it must be — the dedup query takes a
    // client-supplied visit id, so running it earlier would answer questions about a visit the caller
    // may not see), then the photo-count ceiling (TURF-051), then the duplicate lookup finds the
    // earlier upload and the action returns before the insert — so neither the second visit check nor
    // the second count is reached.
    selectQueue.push([{ id: VISIT_ID }], [{ total: 0 }], [insertedRow({ byteSize: 10 })])

    const result = await upload({ idempotencyKey: 'tap-1' })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    // A SUCCESS, not a conflict: the crew tapped Upload and the photo is there. An error would
    // make them retake it.
    expect(result.data.id).toBe(PHOTO_ID)
    // The part that costs money: no second object in the bucket.
    expect(fakeStore.keys).toEqual([])
    expect(recorded.filter((r) => r.kind === 'insert')).toEqual([])
  })

  it('does not look for a duplicate when no key is supplied', async () => {
    // OFFICE, not crew, purely to make the select count legible: a crew scope resolves its crew
    // label through a `crews` subquery, which is a second `db.select()` per visit check and would
    // make this assertion about scope plumbing rather than about the dedup lookup.
    signIn(officeSession())
    visitIsWritable()
    await upload({ idempotencyKey: null })
    // FOUR selects — two visit authorizations and two photo-count checks (TURF-051) — and crucially
    // NOT a fifth. Without a key there is nothing to match on, and a size-only match across a whole
    // visit would silently drop a legitimate before/after pair of the same driveway.
    //
    // The number went from 2 to 4 when the photo ceiling landed, which is exactly what a count-based
    // assertion is for: it forced this comment to be re-read rather than letting a new query slip in
    // unnoticed.
    expect(recorded.filter((r) => r.kind === 'select')).toHaveLength(4)
  })
})

// ---------------------------------------------------------------------------
// 8b. The per-visit photo ceiling (TURF-051)
// ---------------------------------------------------------------------------

describe('the photo ceiling', () => {
  // WHY THIS EXISTS: before it, one authenticated caller could upload photos to a visit forever. The
  // public demo prints its credentials on an indexed page, and every stored photo is ~300KB in a bucket
  // whose lock rule prevents deletion for 120 days — so "unbounded" meant "a stranger can run up a bill
  // you cannot clear for four months".
  //
  // THE CEILING IS CHECKED IN TWO PLACES AND EITHER ONE ALONE STOPS THE WRITE. Measured, not assumed:
  //
  //   action check removed        -> 1 test fails  (the transcode-cost one; the write layer still refuses)
  //   write-layer check removed   -> 0 tests fail  (the action still refuses)
  //   BOTH removed                -> 2 tests fail  (an over-limit photo reaches the bucket)
  //
  // So the low single-layer numbers are the redundancy working rather than a weak test. The action's
  // check exists to avoid paying for a transcode; the write layer's exists because a concurrent upload
  // can take the last slot after the action counted. Only the second is load-bearing for correctness,
  // which is why it is the one inside the write path.

  it('refuses an upload once the visit is at its limit, and stores NOTHING', async () => {
    signIn(officeSession())
    visitIsWritable(MAX_PHOTOS_PER_VISIT)

    const result = await upload({})

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(PHOTO_UPLOAD_ERROR_CODES.tooMany)
    // THE ASSERTION THAT MATTERS. A refusal that still wrote the object would be a cost control that
    // costs money — asserted against the fake store's actual contents rather than a mock's call log.
    expect(fakeStore.keys).toEqual([])
    expect(recorded.filter((r) => r.kind === 'insert')).toEqual([])
  })

  it('refuses BEFORE the transcode, so a rejected upload costs no CPU', async () => {
    // The ordering claim in the action's comment, asserted rather than trusted: the ceiling check sits
    // above the byte pipeline, so an over-limit upload never reaches the slowest step in the request.
    signIn(officeSession())
    visitIsWritable(MAX_PHOTOS_PER_VISIT)

    await upload({})

    expect(fakeTranscoder.calls).toEqual([])
  })

  it('allows the upload that fills the last slot', async () => {
    // THE OFF-BY-ONE, IN THE DIRECTION THAT MATTERS. A cap that refused at 19 would silently cost the
    // crew a photo of a driveway, and nobody would file that as a bug — they would assume the app is
    // flaky. So the boundary is asserted from below as well as above.
    signIn(officeSession())
    visitIsWritable(MAX_PHOTOS_PER_VISIT - 1)

    const result = await upload({})

    expect(result.ok).toBe(true)
    expect(fakeStore.keys).toHaveLength(1)
  })
})

// ---------------------------------------------------------------------------
// 9. Validation
// ---------------------------------------------------------------------------

describe('validation', () => {
  it('rejects a malformed visit id with an inline field error', async () => {
    signIn(officeSession())
    const result = await upload({ visitId: 'not-a-uuid' })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(PHOTO_UPLOAD_ERROR_CODES.validationFailed)
    expect(result.error.fields?.visitId).toBeDefined()
  })

  it('rejects a caption over the length limit', async () => {
    signIn(officeSession())
    const result = await upload({ caption: 'x'.repeat(501) })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.fields?.caption).toBeDefined()
  })

  it('stores an empty caption as null, not as an empty string', async () => {
    signIn(officeSession())
    visitIsWritable()
    await upload({ caption: '   ' })
    expect(insertValues()?.caption).toBeNull()
  })

  it('keeps a caption verbatim rather than stripping characters from it', async () => {
    signIn(officeSession())
    visitIsWritable()
    // § 4.9 forbids dangerouslySetInnerHTML on user text, so React's escaping is the XSS control.
    // Stripping `<` here would corrupt a legitimate caption ("cleared < 2in accumulation").
    await upload({ caption: 'cleared < 2in, salted both walks' })
    expect(insertValues()?.caption).toBe('cleared < 2in, salted both walks')
  })
})

/** A minimal JPEG carrying an APP1/Exif segment with DateTimeOriginal. Big-endian TIFF. */
function jpegWithExifDate(date: string): Uint8Array {
  const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0))
  const u16 = (v: number) => [(v >> 8) & 0xff, v & 0xff]
  const u32 = (v: number) => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]

  const dateAscii = [...ascii(date), 0x00]
  const VALUE_OFFSET = 8 + 2 + 12 + 4
  const tiff = [
    ...ascii('MM'),
    0x00,
    0x2a,
    ...u32(8),
    ...u16(1),
    0x90,
    0x03,
    0x00,
    0x02,
    ...u32(dateAscii.length),
    ...u32(VALUE_OFFSET),
    ...u32(0),
    ...dateAscii,
  ]
  const payload = [...ascii('Exif'), 0x00, 0x00, ...tiff]
  return new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xe1,
    ...u16(payload.length + 2),
    ...payload,
    0xff,
    0xda,
    0x00,
    0x08,
  ])
}
