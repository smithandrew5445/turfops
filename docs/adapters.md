# Vendor adapters

Every paid or external service sits behind an interface **we** define, in our vocabulary.
This is rule 5 of the portability budget (ADR-0011) and the one place YAGNI is deliberately
overruled: these abstractions are justified by a known, dated second implementation — the
phase-2 move off the free tier — not by a general preference for indirection.

**The promise: swapping a vendor touches exactly one file.** This document says which file,
for each capability.

## Layout

One folder per capability under `src/adapters/`:

| File | Role |
|---|---|
| `types.ts` | The interface we own, plus any policy that must survive a vendor swap. Framework-free. |
| `<vendor>.ts` | One implementation. The only file that knows the vendor exists. `server-only`. |
| `fake.ts` | In-memory implementation so tests never hit the network or spend money. |

| Capability | Interface | Phase 1 vendor | Phase 2 | Status |
|---|---|---|---|---|
| Geocoding | `Geocoder` | US Census Geocoder | unchanged | built and tested, **no caller yet** |
| Object storage | `FileStore` | Cloudflare R2 | MinIO on the VPS | built; **read path wired, write path not** |
| Notifications | `Notifier` | — | — | interface + composer built, **no vendor sender yet** |
| Weather | — | NWS/NOAA (ADR-0008) | unchanged | **not built** |

Read "built" as *the adapter exists, is tested against its fake, and is ready*. It does not mean
the app exercises it. Verified as of 2026-08-21:

- **Geocoding has no caller.** Nothing outside `src/adapters/geocoder/` constructs a `Geocoder`,
  because there is no property create/edit route yet — geocoding happens once at creation
  (ADR-0007) and creation is unbuilt (TURF-010, TURF-023). The seed data sets
  `geocode_source: 'manual'` deliberately so seeding never calls the vendor.
- **Object storage is wired for reads only.** `getSignedUrl` is called from
  `src/db/queries/properties.ts` and `visits.ts` to present photo evidence. Nothing calls `put`:
  there is no upload action, route handler, resize or compression step (TURF-022). So a seeded
  photo row's `storage_key` resolves to a signed URL that 404s without real credentials.

## Rules

- Business logic imports **our interface**, never a vendor SDK.
- Every method returns `Result<T>` (ADR-0003 §1). An external service failing is an expected
  outcome, not an exception — a crew tablet on one bar of signal is the normal case, not the
  edge case.
- Implementations **must** translate every vendor error shape into one of our own error codes.
  A Census Bureau HTML error page or an R2 XML fault never reaches the UI.
- Credentials come from the environment only. Error messages name missing **variables**, never
  values.
- **`src/domain/**` must not import this directory.** Pure logic never calls a paid service;
  the caller in `actions/` fetches first and passes data in.
- Dependencies are injected (`fetchImpl`, `now`) so the request path is testable without a
  network and without freezing wall-clock time.

---

## Geocoding — `src/adapters/geocoder/`

```ts
export type Geocoder = {
  geocode(query: GeocodeQuery): Promise<Result<GeocodeHit>>
}
```

One address in, one coordinate out. **Deliberately narrow**: no reverse geocoding, no
autocomplete, no batch endpoint — none of which this app calls. A wider interface is harder to
reimplement against a second vendor, which defeats the seam.

`GeocodeQuery` is `{ addressLine1, city, state, postalCode }`. **Line 2 is absent on purpose**
— a unit number never improves a match and frequently breaks one.

`GeocodeHit` returns `latitude`/`longitude` as **decimal strings**, not numbers, plus
`matchedAddress`, `source`, and `geocodedAt`. The columns are `numeric(9,6)` and the postgres
driver reads and writes them as strings; parsing to a float here and back would introduce the
drift the column type exists to prevent.

`GeocodeSource` is `'census' | 'manual'`, matching the `geocode_source` enum — so a result is
storable without translation.

Error codes: `GEOCODE_NO_MATCH` (the vendor answered and nothing matched — expected for rural
and new-construction addresses, which must stay serviceable without coordinates),
`GEOCODE_INVALID_QUERY`, `GEOCODE_UNAVAILABLE` (retryable).

**Implementation:** `census.ts` — `createCensusGeocoder(fetchImpl = fetch)`. No credentials.
Uses the structured `street`/`city`/`state`/`zip` form rather than the one-line endpoint, which
matches noticeably worse on rural routes. Benchmark `Public_AR_Current`. 5s timeout: long
enough for a slow federal endpoint, short enough that a property form does not hang. Census has
no published response type, so the body is **narrowed by hand rather than cast** — a shape
change on their side becomes a `noMatch`, not a crash on `undefined.x`.

**Fake:** `createFakeGeocoder(seeds)` — seeded address→coordinate pairs; unseeded addresses
return `noMatch`.

**A swap touches:** one new `<vendor>.ts`, and the one call site that constructs it — which does
not exist yet, because property creation is unbuilt (TURF-010). Nothing else — see ADR-0007 for why the cached rows, columns, and the geocode-once rule are all
vendor-independent.

---

## Object storage — `src/adapters/storage/`

```ts
export type FileStore = {
  put(input: PutObjectInput): Promise<Result<StoredObject>>
  get(key: string): Promise<Result<{ body: Uint8Array; contentType: string }>>
  getSignedUrl(key: string, expiresInSeconds: number): Promise<Result<SignedUrl>>
  delete(key: string): Promise<Result<{ key: string }>>
  exists(key: string): Promise<Result<boolean>>
}
```

**Note what is not in the interface: no bucket, endpoint, region, or credentials.** Those are
implementation configuration. A caller that could name a bucket is a caller that has to change
when the bucket changes.

`getSignedUrl` rather than a public bucket URL: photo evidence attaches to a customer's
property and must not be world-readable to anyone who guesses a key.

`PutObjectInput.body` is `Uint8Array<ArrayBuffer>`, not a bare `Uint8Array`. The default type
parameter is `ArrayBufferLike`, which includes `SharedArrayBuffer` and is therefore not
assignable to a fetch body or a Blob. Pinning it at the boundary avoids an assertion in every
implementation.

Error codes: `STORAGE_INVALID_OBJECT`, `STORAGE_OBJECT_NOT_FOUND`, `STORAGE_UNAVAILABLE`
(retryable — the field UI queues and retries, ADR-0003 §3).

### Key generation lives in `types.ts`, not the vendor file

The key **layout** is our decision and must survive a vendor swap unchanged, because it is
already persisted in `photos.storage_key`.

```ts
buildVisitPhotoKey({ visitId, contentType, takenAt, randomId })
// → visits/2026-08-14/<visitId>/<randomId>.jpg
```

Date-prefixed so a bucket listing is chronological and a season's photos can be
lifecycle-expired as one prefix. The random component prevents two crews uploading in the same
second from colliding. `randomId` is injected so key generation is deterministic in a test.

The **uploaded filename is discarded entirely** — it is attacker-controlled text carrying
nothing we need. Content type is validated against an allow-list (`isStorableImageType`: jpeg,
png, webp, heic), never the extension.

The UTC date in the prefix is the one deliberate exception to ADR-0010: this is a storage
partition, not a user-facing date, and a stable prefix matters more than the local calendar
day.

**Implementation:** `s3.ts` — `s3ConfigFromEnv()` then
`createS3FileStore(config, { fetchImpl, now })`. **Signature V4 is implemented by hand**, about
60 lines, rather than taking `@aws-sdk/client-s3`: ~15MB and dozens of transitive packages into
a standalone Docker image, for four operations against an algorithm frozen since 2012. It also
makes the portability promise literal — there is no vendor SDK to swap, only an endpoint and a
credential pair. Path-style addressing throughout, because a self-hosted MinIO has no wildcard
DNS for virtual-host style. `S3_REGION` defaults to `auto` (R2 requires that literal; MinIO
ignores it). `s3ConfigFromEnv` throws on missing configuration, naming variables only, rather
than returning a store whose every call 403s opaquely.

**Documented exit condition:** if this ever needs multipart upload, resumable transfer, or
bucket administration, take the SDK. Photos are ~300KB after compression, far under the 5MB
multipart threshold.

**Fake:** `createFakeFileStore(now)` — an in-memory `Map`, full interface, no network.

**A swap touches:** the endpoint and credentials in `.env`, and nothing else. R2 → MinIO →
Backblaze B2 are the same interface, the same signing, and the same stored `storage_key`
values. That is rule 6 of the portability budget.

---

## Notifications — `src/adapters/notifier/`

```ts
export type Notifier = {
  send(notification: Notification): Promise<Result<NotificationReceipt>>
}

export type ChannelSender = {
  channel: NotificationChannel        // 'email' | 'push'
  canReach(recipient: Recipient): boolean
  send(notification: Notification): Promise<Result<{ providerMessageId: string | null }>>
}
```

**The channel is not a method name.** This is the load-bearing design choice. `send()` takes a
channel-agnostic message plus a set of requested channels; each channel is a `ChannelSender`
registered in the notifier. SMS is out of scope (CLAUDE.md § Cost rules), and adding it later
is a new `sms-<vendor>.ts` plus one entry in `NOTIFICATION_CHANNELS` — **not a reshape.** Had
this been `sendEmail()` / `sendPush()`, every caller and every future delivery-preference row
would need editing to gain a third option.

The `body` is plain text with optional `html`, because a 160-character SMS, a push payload, and
an email body are the **same message at different fidelities**. Each channel renders down from
the richest form it supports; none of them invent content.

`Recipient` carries `email` and `pushSubscriptions` (plural — a crew member has a tablet and a
phone), both independently optional. A channel with no address is **skipped, not failed**.
`smsNumber` is deliberately **not declared**: declaring an unused field invites a caller to
populate it and implies a capability that does not exist.

### The email-first rule is policy in `types.ts`, not a convention

```ts
export type NotificationImportance = 'important' | 'ambient'

export function defaultChannelsFor(importance) {
  return importance === 'important' ? ['email', 'push'] : ['push']
}
```

`resolveChannels()` **adds email back** if a caller asks for push-only on an `important`
message. That is not tidiness overriding a caller: a homeowner who never installed the PWA or
never granted notification permission would otherwise never learn their invoice is ready —
exactly the failure ADR-0003 is written against ("an invoice that looks sent and was not").
Crew push is different and safe to rely on: few devices, and we control them. `ambient` may be
push-only — a crew "next stop ready" ping is not worth an email.

Encoding it here means "important is never push-only" is one rule in one place, rather than a
convention every future call site has to remember.

### The receipt reports every channel

`NotificationReceipt.outcomes` gives each channel a status of `sent` | `skipped` | `failed` |
`duplicate`, not a bare boolean — because "the push went out and the email bounced" is the state
the office needs to see. `ok: false` means nothing was delivered anywhere
(`NOTIFY_ALL_CHANNELS_FAILED`), and the caller must surface it, never swallow it.

**Composer:** `createChannelNotifier(senders, { registry })` in `channel-notifier.ts` — holds
the fan-out policy (which channels, what counts as total failure) and is **vendor-free on
purpose**. Each vendor module holds only its own transport. This is the seam that makes SMS
additive: `createChannelNotifier([email, push, sms])`.

**Idempotency:** `Notification.idempotencyKey` against a `SentRegistry`.
`createInMemorySentRegistry()` is the default and is honest about its limits — it stops the
double-submit and the retry-within-one-process, **not** a duplicate across two server
instances. `TODO(TURF-015)` in the file: back it with a `notification_deliveries` table when
billing notifications ship, because a duplicate invoice email across instances is the case that
needs durable storage.

**Status: no vendor sender exists yet.** `email-<vendor>.ts` and `push.ts` are unwritten.
Nothing in the app sends notifications today. The interface, the composer, the channel policy,
and the fakes are built and tested.

**Fake:** `createFakeChannelSender(channel)` records sent messages for assertions;
`createFakeNotifier()` composes fakes for both channels.

**A swap touches:** one `ChannelSender` module. Resend → SES → Postmark is one file, because the
fan-out policy, the email-first rule, and the receipt shape are all in `types.ts` and
`channel-notifier.ts`.

---

## Weather — not built

Decided in ADR-0008: **NWS/NOAA**, free and keyless, with **no commercial restriction**.
**Open-Meteo is rejected** — its free tier is non-commercial only, which phase 2 would violate.

When built, `src/adapters/weather/` follows the same shape: `types.ts` with an interface in our
vocabulary, `nws.ts`, and `fake.ts`. Weather is **polled on a schedule and cached, never
fetched per page load**, via an authenticated route handler rather than a platform cron
(ADR-0011 rule 3).

---

## What is deliberately *not* an adapter

Rule 5 is scoped to **paid external services**, where the dated second implementation actually
exists. It is not a license to abstract everything:

- **Drizzle is not wrapped in a repository pattern.** Drizzle *is* the abstraction (ADR-0001),
  and the portability requirement is satisfied by plain Postgres and a standard connection
  string.
- **Next.js is not abstracted.** Rule 1 of ADR-0001 keeps `src/domain/` framework-free, which
  is the portable part; the framework itself is not going anywhere.
- **Better Auth is a library running in our process against our own tables** — rule 4 is
  satisfied by that property, not by an interface over it. The one seam that does exist,
  `src/auth/session-provider.ts`, is there for a different reason: it decouples the finished,
  tested authorization model from an unwired library.
