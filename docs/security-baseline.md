# Security baseline — Slice 1

Owner: `sentinel`. Binding for every agent and every human touching this codebase.
Refs: TURF-011, ADR-0002, ADR-0003, `docs/standards.md` § Security.

## Why this document is proportionate, not paranoid

Phase 1 is a portfolio demo with seeded data. Phase 2 is the tool the owner runs a real
business on, holding **real customer names, home addresses, property access notes, gate
codes, and payment records.**

A landscaping database is a list of houses, when nobody is home, and how to get in. The
phase-1 decisions below are chosen so phase 2 needs no rework — not because a demo is under
attack.

---

## 1. The role model

Roles are a modeled enum, never an `is_admin` boolean (`CLAUDE.md` § Known future
direction). Source of truth: `src/lib/auth/roles.ts`.

```
office    — the owner/operator. Full access. Single-tenant, no multi-tenancy ever.
crew      — field staff on a tablet. TODAY'S ASSIGNED WORK ONLY.
customer  — DECLARED, NOT ENABLED. Reserved for the portal phase.
```

`customer` is in `ROLES` and absent from `ENABLED_ROLES`. Its permission set is **empty**,
so if the value ever reaches a guard before the portal is built, every check fails closed.
Adding the role later is granting permissions and flipping one array — no migration, no
boolean retrofit.

### What each role may read and write

Permissions are named capabilities with an explicit **scope** suffix, because "crew may read
visits" and "crew may read today's assigned visits" are different permissions, and
collapsing them is precisely how a full customer list leaks.

| Capability | office | crew | customer |
|---|---|---|---|
| `visit:read:assigned_today` | ✅ | ✅ | ❌ |
| `visit:read:all` | ✅ | ❌ | ❌ |
| `visit:write:field_progress` (start/complete/skip, crew note, arrival/departure) | ✅ | ✅ | ❌ |
| `visit:write:job_costing` (revenue, labor cost, materials) | ✅ | ❌ | ❌ |
| `visit:write:schedule` (create, reschedule, cancel, assign) | ✅ | ❌ | ❌ |
| `customer:read:for_assigned_visit` (the one account behind a visit on the route) | ✅ | ✅ | ❌ |
| `customer:read:list` (the book of business) | ✅ | ❌ | ❌ |
| `customer:write` | ✅ | ❌ | ❌ |
| `property:read:for_assigned_visit` | ✅ | ✅ | ❌ |
| `property:read:list` | ✅ | ❌ | ❌ |
| `property:write` | ✅ | ❌ | ❌ |
| `pricing:read` | ✅ | ❌ | ❌ |
| `financials:read` (revenue, labor cost, margin, per-worker profitability) | ✅ | ❌ | ❌ |
| `photo:write` | ✅ | ✅ | ❌ |
| `photo:read:for_assigned_visit` | ✅ | ✅ | ❌ |
| `photo:read:all` | ✅ | ❌ | ❌ |
| `photo:moderate` | ✅ | ❌ | ❌ |
| `division:write` | ✅ | ❌ | ❌ |
| `user:manage` | ✅ | ❌ | ❌ |

Crew grants are an **allow-list**, so a permission added later is denied to crew by default
rather than silently inherited.

### The hard rule, enforced three ways

> **Crew cannot read pricing, financials, revenue fields, or the full customer list.
> Crew sees today's assigned work only.**

This is not a comment. It is enforced by:

1. **`CREW_FORBIDDEN_PERMISSIONS` + `assertGrantInvariants()`** — runs at module load. Grant
   crew any forbidden capability and the process **throws on import**; the app will not boot.
2. **Row scope, `visitScopeFor()`** — a crew authorization returns
   `{ kind: 'assigned_today', assignedCrew, localDate }`. The WHERE clause arrives *with* the
   permission, so a caller cannot forget to filter. A crew session with no crew assignment or
   no resolved date gets `{ kind: 'none' }` — never `all`. Failing open there would hand a
   tablet the entire route book.
3. **Column omission at the query, then a runtime tripwire.** Row scoping is not enough. A crew
   member legitimately reads a visit on their route, and that same row carries `revenue_micros`
   and `labor_cost_micros`. Selecting the row is allowed; letting those columns reach the device
   is not. Three layers, in the order they fire:

   **(a) The money columns are never SELECTed for a viewer without `financials:read`.** This is
   the primary control and the cheapest one — an unread column cannot leak. See the conditional
   column spread in `src/db/queries/todays-route.ts` (`ROUTE_MONEY_COLUMNS`) and
   `src/db/queries/property-activity.ts` (`VISIT_MONEY_COLUMNS`). Money keys are typed
   **optional and absent, not null**, so they cannot reach an RSC payload at all. This matters
   more than it looks: a Server Component that *renders* a subset still **serializes the whole
   object**, so an unrendered money column is still a money column shipped to a tablet.

   **(b) The crew view model has no field able to hold money.** `FieldDay`
   (`src/components/field/field-view-model.ts`) declares no revenue, price, rate, invoice, or
   labor-cost field, so adding one is a compile error rather than a review catch.

   **(c) `assertNoRestrictedFields()`, wired at the crew read boundary.** (a) and (b) are both
   static: (a) is a conditional spread a refactor can flatten, and (b) only constrains code the
   compiler sees — a `...row` spread, a `Record<string, unknown>`, or an `as` cast walks past it.
   So `getTodayForCrew()` in `src/db/queries/visits.ts` asserts on the assembled payload as its
   last statement before returning. It **throws** (ADR-0003 § 2 — a forgotten redaction is a bug,
   not an expected failure). `stripRestrictedFields()` remains the filtering counterpart for a
   payload whose shape we do not control.

   **Why a throw is acceptable on a crew screen.** ADR-0003 § 3 says field failures queue rather
   than fail — but § 3 governs a crew's *write* on a dead connection, not a server-side
   programming bug. There is no honest degraded rendering of "we assembled a payload containing
   the customer's revenue". The cost of throwing is an error boundary with a retry
   (`src/app/(field)/today/error.tsx`); the cost of not throwing is per-job revenue on a tablet,
   which `CLAUDE.md` makes office-only forever. That trade only holds because the assertion
   cannot fire on well-formed data — see the name rule below.

   **The name rule, and why it is not a substring match.** A money field is recognised by an
   explicit column list, plus a **unit suffix** (`/(micros|cents)$/i` — every money column in
   this schema carries the unit), plus **whole-segment** money vocabulary (`unitPrice` splits to
   `[unit, price]`, so `stops` can never be read as part of a money word).
   `total`/`subtotal` count only in **trailing** position (`lineTotal` is a sum; `totalStops` is
   a quantifier).

   > The pattern was previously a raw substring match including `/total/`, which matched
   > **`totalStops`** — the crew screen's required "Stop 3 of 11" counter. That made the entire
   > redaction layer unwireable: the tripwire would have thrown on every field render and the
   > stripper would have silently deleted the stop count. **"False positives fail closed" is only
   > true for a field nobody needs.** The full `FieldDay` key set is now asserted
   > non-restricted by test (`src/lib/auth/roles.test.ts`), so this class of breakage is caught
   > in CI rather than on a tablet at 6am.

Money is **microdollars** (`bigint`, 1 dollar = `1_000_000n`) per `src/lib/money.ts`. Both
the `*Micros` and legacy `*Cents` spellings stay in the restricted list: a stale query using
an old name must not become a redaction hole.

Per-worker profitability is office-only forever (`CLAUDE.md`, `docs/roadmap.md` § Slice 6).

---

## 2. Server Action authorization — and why UI-hiding is not security

**A Server Action is a public HTTP endpoint.** Next.js compiles it to a callable URL with a
generated action ID, and anyone who has ever loaded the page can `curl` it with arbitrary
arguments. The syntax makes the call feel local; it is not (ADR-0002).

> "The office layout doesn't render this button" protects **nothing**.
> Hiding a UI control hides a control, not an endpoint.

### The requirement

**Every Server Action authorizes as its first statement, then validates, then acts.**

```ts
'use server'
import { requirePermission } from '@/auth/guard'
import { stripRestrictedFields } from '@/lib/auth'

export async function completeVisit(input: unknown): Promise<Result<Visit>> {
  // 1. AUTHORIZE — first statement, always.
  const auth = await requirePermission('visit:write:field_progress')
  if (!auth.ok) return auth

  // 2. VALIDATE — parse, don't trust.
  const parsed = completeVisitSchema.safeParse(input)
  if (!parsed.success) return err({ code: 'VALIDATION_FAILED', ... })

  // 3. ACT — scoped by auth.data.scope, never by an unscoped query.
  const visit = await completeVisitForScope(auth.data.scope, parsed.data)
  if (!visit.ok) return visit

  // 4. REDACT on the way out.
  return ok(stripRestrictedFields(auth.data.role, visit.data))
}
```

Guards return `Result<Authorized>`, never throw (ADR-0003 § 1). This is deliberate: a thrown
`ForbiddenError` can be swallowed by an enclosing `try/catch` and fall through to the happy
path. A `Result` makes TypeScript refuse to compile the code that ignores the denial.

**Sensitive reads authorize too.** A Server Component that renders the customer list calls
the same guard. "Read" is not exempt — the customer list *is* the sensitive asset.

**Denial messages are deliberately vague and identical.** "office role required" tells an
attacker which role to phish; "financials:read denied" maps the permission model for free.
Both codes (`UNAUTHENTICATED`, `FORBIDDEN`) carry one generic message, asserted by test.

**The edge proxy is not the boundary.** `src/proxy.ts` (Next 16's replacement for
`middleware.ts`) runs on the edge with no database.
It can see only that a session cookie is *present* — not valid, unexpired, or which role it
carries. An attacker sets any cookie value and walks past it. It exists so a signed-out user
gets a sign-in page instead of an error boundary. It is LIVE as of TURF-021: `/sign-in` exists, so
the `IS_AUTH_WIRED` flag that kept it inert was deleted along with its branch. Role redirects live in the layouts, where
the real role can be read; `routeAccessFor()` default-denies an unrecognised route to crew,
so adding a screen cannot expose it by omission.

---

## 3. Secrets

- **Environment variables only.** `.env` is gitignored; `.env.example` is committed with
  placeholders. Verified: no real secret is present in the repo as of this baseline.
- **`NEXT_PUBLIC_*` is public.** It is inlined into the JavaScript bundle and shipped to
  every browser. Treat it as printed on a billboard. No key, token, or connection string
  ever carries that prefix.
- **`server-only` as a build-time guard.** `src/auth/config.ts` and `src/auth/guard.ts`
  import `'server-only'`, so importing them from a client component is a *build error*
  rather than a code-review catch.
- **`AUTH_SECRET` is validated at boot** (`requireAuthSecret()`): missing, under 32 chars, or
  still the placeholder → throw. A deploy that appears to work with a placeholder secret is
  worse than one that refuses to start.
- **Never a secret in a log line.** Not in an error message, not in a thrown `Error`, not in
  a stack trace reaching a client. `requireAuthSecret()` returns the value and never
  interpolates it. Log the *fact* of an auth failure, never the credential or the token.
- **Never leak internals to a client.** No stack trace, no SQL, no internal identifier
  (ADR-0003 § 2).
- **Anything ever committed is permanently compromised.** Rotate it and treat git history as
  public, forever. Rewriting history does not un-clone the repo.
- Password hashes and OAuth tokens live on `accounts`, never on `users`, so a query selecting
  a user for display cannot serialize a credential into a Server Component payload.

### Session tokens are stored raw. This is deliberate — see ADR-0012.

`sessions.token_hash` originally held a SHA-256 of the cookie token, so that a leaked database
dump would not hand an attacker live sessions. **That column is being renamed to `token` and
will hold the raw value**, because Better Auth finds sessions by equality on the token.

The control that replaces it is the **cookie signature**. Better Auth does not put the raw
token in the cookie: it HMAC-signs with `AUTH_SECRET`
(`node_modules/better-auth/dist/cookies/index.mjs:172`, verified by reading), and an
unverifiable cookie is rejected before any database lookup. So:

- **Attacker with the database only** (leaked backup, old snapshot, SQL injection, psql
  access) cannot mint a usable cookie without `AUTH_SECRET`, which lives in the environment,
  not the database. Hashing added nothing they were not already stopped by.
- **Attacker with the database *and* `AUTH_SECRET`** (host compromise, `.env` committed, leaked
  CI env) can *forge* a cookie for any token, or insert their own session row. Hashing would
  cost them one SQL statement. They also already hold every address, gate code and payment
  record, so the session token is not the asset.

Hashing therefore defended a threat that is either already covered or already lost. The full
reasoning, including why this does *not* contradict the defence-in-depth call on the crew money
tripwire (§ 1 layer 3), is in ADR-0012.

**The consequence to hold onto: `AUTH_SECRET` is now load-bearing for session *integrity*, not
just confidentiality.** It is the single control between a database dump and live sessions.
Rotating it invalidates every session, which is the correct incident response to a suspected
dump. It is already validated at boot by `requireAuthSecret()`.

### Password-reset tokens ARE hashed — and previously the wrong column was

`verification.storeIdentifier: 'hashed'` is required in the Better Auth config. It routes every
verification identifier through SHA-256 + base64url
(`node_modules/better-auth/dist/db/verification-token-storage.mjs:4-13`) on both write and
read.

This matters more than session-token hashing did. A password-reset token grants **account
takeover in one HTTP request**, and unlike a session token it is *not* protected by a cookie
signature — it arrives as a plain URL path segment (`/reset-password/:token`). An attacker
holding only a database dump with one unexpired reset row walks straight into the office
account.

Our old `verifications.value_hash` did **not** protect this. Verified by reading
`node_modules/better-auth/dist/api/routes/password.mjs:75-78`: the library puts the random
token in **`identifier`** (`reset-password:<token>`) and puts the **user id** in `value`. We
were hashing a user id. The unique index on it was also a latent bug — two concurrent
verifications for one user would collide. Both are corrected in ADR-0012's column spec.

---

## 3a. Rate limiting on auth endpoints — decided, ships with the wiring

**Ruling: use Better Auth's built-in limiter with `storage: 'database'`, and include the
`rate_limits` table in the same migration as the ADR-0012 auth changes.** Not a follow-up
ticket. It is one table and one config block, and the alternative is shipping a login the
owner's own credentials can be stuffed against.

Verified by reading `node_modules/better-auth/dist/api/rate-limiter/index.mjs:302-317`
(`getDefaultSpecialRules`), the defaults already cover the paths that matter:

| Paths | Limit |
|---|---|
| `/sign-in`, `/sign-up`, `/change-password`, `/change-email` | 3 per 10s |
| `/request-password-reset`, `/send-verification-email`, `/forget-password` | 3 per 60s |

Rate limiting is enabled in production by default (`enabled?: boolean` — "By default, rate
limiting is only enabled on production", `init-options.d.mts:199-202`).

**Why `storage: 'database'` and not the `'memory'` default.** Memory is per-instance. On
Vercel each lambda gets its own counter and loses it when the instance recycles, so under
concurrency — precisely the condition credential stuffing creates — a memory counter is close
to no counter. Postgres is the only shared state we have, and ADR-0011 rule 1 rules out adding
Redis. Cost is one narrow table with a `text` primary key.

Column spec for `rate_limits` is in ADR-0012. The one trap: `last_request` must be **bigint**,
not integer — the library declares `bigint: true` and stores `Date.now()` epoch milliseconds.

This does **not** cover paid external calls. Better Auth only limits its own routes; geocoding,
email and push need their own throttle (TURF-019).

---

## 4. File upload safety — binding rules for TURF-005

Job-site photos are the largest untrusted-input surface in the app, and the future customer
portal makes them *externally* untrusted (`photos.source = 'customer'`).

1. **Validate actual content type, not the filename extension.** Sniff the magic bytes and
   accept an allow-list (`image/jpeg`, `image/png`, `image/webp`, `image/heic`). `.jpg` is a
   claim by the client, not a fact. Reject on mismatch between sniffed type and declared type.
2. **Server-generated filenames only.** The storage key is a server-side UUID plus a
   sanitized extension derived from the *sniffed* type. A client-supplied path is never used,
   never joined, never echoed. This kills path traversal (`../../etc/...`) and object
   overwrite in one move. `photos.storage_key` holds an object key, never a full URL.
3. **Hard size cap, enforced before the body is buffered.** ~10 MB per file, and a per-request
   file count cap. An uncapped upload endpoint is a free denial-of-service and, on metered
   object storage, a billing incident. Reject with a typed `AppError`, not a crash.
4. **Re-encode server-side.** Compress and resize to ~300KB (`CLAUDE.md` § Cost rules). This
   is also a security control: re-encoding through an image pipeline discards a
   polyglot/embedded payload rather than storing it.
5. **Strip EXIF GPS.** Default is **strip**.
   > **A retained EXIF GPS tag means we are storing the precise coordinates of a customer's
   > home in an image file.** Combined with the crew notes and gate codes already in this
   > database, that is a list of houses, how to get in, and exactly where they are. If GPS
   > is ever deliberately retained (a plausible liability-documentation argument for snow
   > work), it must be an explicit, documented, per-division decision — and those objects are
   > then as sensitive as the customer table itself.
   Preserve `EXIF DateTimeOriginal` into `photos.taken_at` (it is the liability-relevant
   timestamp) and drop the rest of the metadata block.
6. **Store outside the web root**, in S3-compatible object storage, served via short-lived
   signed URLs. **No public bucket.** A public bucket makes every job-site photo — and any
   address visible in it — world-readable to anyone who guesses a key.
7. **Authorize the upload and the read.** `photo:write` to upload;
   `photo:read:for_assigned_visit` means a crew member cannot enumerate another crew's
   photos. Signed URLs are minted only after the guard passes.
8. **Customer-sourced photos are moderated.** `moderation_status` defaults to `pending` for
   `source = 'customer'`: an untrusted external upload is a *request*, not a service record.
9. **Never render user-supplied HTML or captions through `dangerouslySetInnerHTML`.**

---

### Status: IMPLEMENTED as of TURF-022 — what enforces each rule

The nine rules above were written before an upload path existed. It exists now, and this table is
the map from rule to the code that enforces it and the test that proves it. `conduit` filled this
in; the rules themselves are `sentinel`'s and are unchanged.

| Rule | Enforced by | Proven by |
|---|---|---|
| 1. Sniff the bytes, not the extension | `sniffImageType` (`src/adapters/storage/image-bytes.ts`), called before anything else touches the buffer | `image-bytes.test.ts` (a PHP script, a PDF, an ELF binary, an MP4 sharing HEIC's container, a RIFF that is really WAV, a GIF); `e2e/photos.spec.ts` uploads a script named `driveway.jpg` declared `image/jpeg` and gets a 400 |
| 2. Server-generated filenames | `buildVisitPhotoKey`; the action has **no parameter** for a filename or declared type | `photos.test.ts` (key shape); e2e uploads a file named `../../etc/passwd` and asserts the stored key contains neither `..` nor `passwd` |
| 3. Hard size cap before buffering | `readCapped` streams with a ceiling and cancels the stream (`src/app/api/photos/route.ts`); re-checked on the buffer in the action | `photos.test.ts` (declared and actual, and that the transcoder is never invoked); e2e sends 13MB and gets 413 |
| 4. Re-encode server-side | `createSharpTranscoder`, **mandatory** — see the decision note below | `sharp-transcoder.test.ts` asserts an appended `<?php` payload is absent from the output bytes, and that a 12MP input lands ~340KB |
| 5. Strip EXIF GPS, keep DateTimeOriginal | Timestamp read from the original bytes *before* the re-encode discards the metadata block; no `.withMetadata()` call exists | `sharp-transcoder.test.ts` asserts GPS absent from the **output bytes** (not that a flag was passed); `containsExifGpsBlock` is also a runtime last-line check in the action |
| 6. No public bucket, short-lived signed URLs | Unchanged read path (`getSignedUrl`, 900s); write path stores `private, max-age=…, immutable` and never a public URL | Existing read-path tests |
| 7. Authorize the upload **and** the row | `requirePermission('photo:write')` as the action's first statement, **plus** `assertVisitWritable`, which scopes a crew to its own assigned visit | `photos.test.ts` (denied caller touches no storage, no transcoder, no database; a crew cannot attach to another crew's visit) |
| 8. Customer photos are moderated | `PHOTO_SOURCE_BY_ROLE` → `moderationStatusFor`, both derived from the session; no request field for either | `photos.test.ts` (a body attempting `source: 'customer'` is ignored); e2e proves a `pending` row is outside the read query's predicate and enters it on approval |
| 9. No `dangerouslySetInnerHTML` on captions | Captions stored verbatim and rendered as text | `photos.test.ts` asserts a caption containing `<` is stored unmodified rather than stripped |

**Three decisions worth recording, because a future reader will otherwise re-litigate them:**

1. **Bytes pass through the app server; there is no presigned direct-to-bucket PUT.** A presigned
   PUT defeats rules 1, 3, 4 and 5 simultaneously — they are all operations on bytes, and a direct
   upload means no code of ours ever sees them. The mitigations (a policy `Content-Length`
   condition, a post-upload sweep, a storage-event trigger) either inspect no content or require a
   vendor primitive with no MinIO equivalent, violating portability rule 3.
2. **Re-encoding is mandatory: the upload fails closed.** If the image pipeline is unavailable
   nothing is stored. A best-effort fallback would store the raw, unvalidated, GPS-bearing buffer
   precisely when something is already wrong. The cost — a crew cannot document a job — is
   mitigated by `probe()` (so a missing native binary is a deploy-time answer, not a 6am one) and
   by distinguishing `PHOTO_UNDECODABLE` ("retake this photo") from `PHOTO_PIPELINE_UNAVAILABLE`
   ("keep it, retry"), because those need opposite behaviour from a field client. No failure
   message ever implies the photo was saved.
3. **The upload path cannot produce `source = 'customer'`.** Source is derived from the session
   role, and the `customer` role is declared-but-not-enabled with an empty permission set. Accepting
   customer uploads today would mean an unauthenticated write endpoint for untrusted images built
   before the moderation UI that reviews them. The source→moderation *policy* ships and is tested;
   the intake does not.

**Two gaps this ticket did not close, recorded rather than left implicit:**

- **A signed URL is a bearer capability that outlives the session.** It keeps working after sign-out
  for its full TTL and **cannot be revoked**. A short TTL (900s) is the only mitigation available and
  nothing here implies otherwise. Note `presignGet` still permits a TTL up to 604800s (7 days); the
  photo read path asks for 900s, but the adapter would honour a longer request from a future caller.
- **`fileStore.delete` now has exactly one production caller** — the orphan cleanup when a row insert
  fails after the object was written. Deleting the object behind a **soft-deleted** photo
  (`photos.deleted_at`) still has no caller, so those objects are retained indefinitely. That is a
  cost and retention question, not a correctness one, and it needs a deliberate decision about how
  long evidence must outlive its row.

## 4a. The public demo is a writable deployment — TURF-036

### The problem, stated exactly

Three individually-correct facts:

1. The demo office credentials are printed on `src/components/public/demo-credentials.tsx`, on a
   landing page that sets `robots: { index: true }`. **That is correct** for a portfolio piece — a
   demo nobody can enter demonstrates nothing — and it is out of scope to change.
2. RBAC is working. The office role legitimately holds `customer:write`, `property:write`,
   `visit:write:schedule` and `equipment:write`, and **sixteen write actions** are reachable with
   those credentials.
3. `src/db/seed/index.ts` never deletes, which is right for a database that doubles as the owner's
   real one — and therefore **cannot clean up after a visitor.**

Jointly: anyone who finds the demo can write rows that persist indefinitely, are visible to the
next reader, and that the documented recovery path (`npm run db:seed`) cannot remove.
`updateCrewNotes` is the shortest path from an anonymous visitor to arbitrary text on the crew
screen. The sentence worth keeping: **the seed being clean does not help, because the seed is not
the only writer.**

### The decision: scoped persistence, not scoped permission

Three options were on the table — (a) write-denial for the demo account outside an allow-list,
(b) a scheduled truncate-and-reseed, (c) both. **We chose (b), and deliberately did not add (a).**

The reasoning, including what it costs:

- **Write-denial breaks the demo's main claim.** "The office can book, cancel and reschedule work"
  is a large fraction of what a hiring manager should see working, and the writes a visitor
  naturally tries — book a visit, cancel one, edit a note — are exactly the ones that demonstrate
  it. A read-only demo of a field-service app is a screenshot gallery with a login.
- **An allow-list of permitted screens is a second authorization model,** which has to be correct
  on both settings and is therefore only exercised on one deployment. That is the code path nobody
  tests. It would also have put a "this is a demo" wall in front of a visitor *after* they invested
  effort in a form.
- **The real requirement is not "the visitor must not write". It is "the visitor's writes must not
  outlive their visit."** Deleting them afterwards satisfies that without touching the request path
  at all, so the demo and the business run byte-identical write logic.

**What it costs, stated plainly: the demo stays dirty until the next reset.** The window is up to
24 hours on a nightly schedule. That is acceptable because the blast radius inside the window is a
degraded demo and nothing more — every visitor-writable table today holds business records, not
person-shaped ones, and the reset restores the seeded state exactly. It stops being acceptable the
moment a `crew_members` record is reachable, which is why TURF-036's last criterion (**no
person-shaped record on the public demo until this ships**) is a hard requirement, and why this
section exists rather than a comment in a script.

The residual risk the reset does not cover: **a visitor can degrade the demo for other visitors
during the window.** Accepted, and the tightest available mitigation is the reset cadence, which
is a config change.

### The person-shaped boundary — ruled 2026-08-28, enforced by a test

The paragraph above deferred to a `sentinel` review of employee/crew-member PII. That review is
closed. The ruling, and it is enforced by `src/db/destructive/person-shaped.test.ts` rather than by
this document:

**1. No person-shaped record on the public demo — permanently, not pending mitigation.** Not because
of the hostile visitor. TURF-036 named the likelier path and it is still the operative one: *"it is
the owner testing the feature with their real crew's real details, on the deployment whose credentials
are printed on an indexed page."* The nightly reset does not answer it, because a reset controls
**retention** and this is a **disclosure** problem — eight hours between an 8pm entry and a 04:00 cron
that Vercel Hobby fires only at an approximate hour. And there is nothing to weigh against it: the
demo's audience is a hiring manager, and a personnel screen demonstrates nothing the existing
role/redaction work does not already demonstrate better.

**2. Gate by SEED, never by flag.** When employee records ship they ship as ONE code path on both
deployments — identical schema, identical actions, identical guards — and the demo's seed simply
writes zero rows, so the screen renders its empty state. `src/lib/demo/demo-mode.ts` already forbids
the alternative: a per-deployment branch "puts the untested path on the owner's own instance." The
table would go in the purge with an empty seeded-id list, which needs a new `PURGE_ALL`
classification, since `seeded-ids.ts` deliberately refuses an empty list today (`not in ()` deletes
everything).

**3. The field line sits after a work phone number.** Ranked by what a breach does to a person, not by
how sensitive the word sounds:

| Field | Ruling |
|---|---|
| First name, last name, employment type, certification + expiry, one work phone | **May exist.** Name-plus-phone sits below the threshold most US state breach statutes set — they generally require a name PLUS a protected element. |
| Home address | **Not without a named feature that cannot work otherwise.** Beside a work schedule in this same database it is a record of when somebody is *not home*. This project already treats that as the core sensitivity for customers; an employee is owed the same. |
| Emergency contact | **No.** It is a *third party's* details, collected from someone who never touched this system and cannot consent — the reasoning ADR-0016 used to refuse recording a consent that does not exist. It is also more use on paper in the truck, which is where an accident scene is. |
| Pay rate on a person | **No**, and this one is not about law. A rate column becomes crew-readable the first careless join into a crew-facing screen, and CLAUDE.md's "per-worker profitability is office-only, never crew-visible" is then false. Job costing needs a cost on the LABOUR RECORD, not an attribute of a human. |
| SSN, tax id, date of birth, driver's licence number | **Never, in this application.** Categorical. An unencrypted SSN in a breach turns a bad afternoon into a reportable incident with statutory deadlines in most states. Payroll is a third-party service whose entire job is holding that field under its own compliance regime; the correct design is to never possess it, which is free and needs no controls. |

**Not verified, and flagged rather than asserted:** the specific state's breach-notification statute
and business-record retention period. If a home-address or pay-rate field is ever proposed, that is a
question for the owner's accountant or a lawyer, not for an agent. The point of the line above is that
ranks 1–5 keep the question from needing to be asked.

**4. Sever, don't delete.** A departing employee is not removed — job-costing history joins to them and
equipment/visit history is a liability record. `ended_at` plus `on delete restrict`, matching
`users.disabled_at`'s existing reasoning ("a seasonal crew member returns next spring"). Contact fields
are nulled some months after departure; the NAME and certifications are retained, because "crew 2's
tablet piled snow on the septic field" is not a defence and redacting the name would destroy the exact
value the record was collected for.

**A note on what that fourth point joins.** It is the third member of a family this document already
flags: `fileStore.delete` has no caller, `revokeSessionsForUser` is unwritten, and now a personnel
redaction sweep would be a third unimplemented deletion. **Deletion is this project's weakest area**,
and that is worth stating plainly here rather than discovering it a third time.

### The mechanism, and where it sits

Nothing in the request path. Four pieces:

| Piece | File | What it does |
|---|---|---|
| Allow-list guard | `src/db/destructive/allowed-database.ts` | Refuses any destructive run whose `DATABASE_URL` does not name a disposable database |
| Seeded-id set | `src/db/destructive/seeded-ids.ts` | Derives, from the seed's own row objects, exactly which ids the seed owns |
| Purge + restore | `src/db/destructive/demo-reset.ts` | Deletes non-seeded rows, then re-upserts the seeded ones over whatever a visitor left in them |
| Entry points | `src/db/destructive/reset-demo.ts`, `src/app/api/cron/reset-demo/route.ts` | CLI (`npm run db:reset-demo`) and authenticated cron route |

Two halves, because a visitor degrades a demo in two ways and only one is a new row: the
**purge** removes the customer they invented; the **restore** fixes the crew note they rewrote and
the visit they cancelled, which no delete can repair.

`NEXT_PUBLIC_DEMO_MODE` (`src/lib/demo/demo-mode.ts`) controls **one thing only**: the banner
telling visitors their changes reset nightly. It gates no permission, query or write path, so a
misconfigured flag can mislabel a banner and can never grant or deny a write. That banner is this
design's answer to the ticket's "readable message explaining this is a demo" criterion — because
nothing is denied, the message belongs up front rather than on a wall.

### The guard on the destructive path

**An allow-list of database names, not a deny-list, and no environment override.** Only
`turfops_demo`, `turfops_test`, `turfops_e2e`, `turfops_scratch`, or a name ending `_demo` /
`_test` / `_e2e` / `_scratch` may be reset. `turfops` — today both the owner's real database and
the demo — is refused, which is what forces the two-connection-string deployment (README §
Hosting) to be real rather than documented. TURF-034 uses the same guard for its scratch database;
one implementation, because the copy that drifts is the one that drops the owner's data.

It throws rather than returning a `Result` (a deliberate ADR-0003 § 2 case: a destructive script
aimed at the wrong database is a configuration error, not a failure a caller should get to step
past), and it asserts **before** the lazy `db` proxy is woken, so a refused run opens no connection
at all.

### Verified by execution, not by reading

- The refusal fires and exits non-zero on a non-disposable name, with no connection opened.
- Against a `pg_dump` copy of the live database (`turf036_verify_scratch`, dropped afterwards),
  seeded with a simulated visitor's damage — an invented customer, property and equipment record,
  a rewritten crew note on 12 seeded properties, the in-progress visit cancelled, and a status
  event written against a seeded visit — the reset purged 4 non-seeded rows and restored the demo
  to **exactly** the pre-damage counts: 71 visits, 185 status events, 10 customers, 16 properties,
  16 equipment, 14 photos, 10 assignments, 3 assists, 3 divisions, 2 crews, 2 users. The
  vandalised note was gone and the in-progress visit was back.
- A second consecutive run purged 0 rows and changed no counts, so the reset is idempotent.
- `src/db/destructive/seeded-ids.test.ts` fails if a new table is added to the schema without
  being classified purgeable or exempt — the check that stops this ticket reopening silently.
- The live `turfops` database was never a target of a destructive run and its row counts are
  unchanged.

**Criterion 1 is now satisfied, and the whole path was exercised over HTTP (2026-08-22).** Until
today `turfops_demo` did not exist, so the guard was enforcing a separation nothing had tested — the
reset had only ever been proven against a temporary `pg_dump` copy. What was verified:

- `turfops_demo` created and migrated **through drizzle-kit**, not by replaying SQL by hand, so its
  `drizzle.__drizzle_migrations` ledger has all six entries and a future `db:migrate` will not try to
  replay from empty. 15 tables, 49 check constraints, seeded to the exact demo counts.
- A simulated visitor's damage on the real demo database — an invented customer row, and the standing
  crew notes on 1418 Kestrel Ridge Ln overwritten with `'defaced by a visitor'` — was **fully repaired**:
  the row purged, the three-line seeded note restored verbatim. Both halves, not just the delete.
- **The cron route's authorization was tested over HTTP for the first time**, and every branch behaves:
  `GET` → 405 (only `POST` is exported), `POST` with no header → 404, wrong secret → 404, and — the
  branch worth naming — the **placeholder** `CRON_SECRET` also → 404. An unconfigured destructive
  endpoint is unreachable rather than unprotected, which is a design claim this file made and nothing
  had checked.
- **The case that matters most: a fully authorized reset, aimed at `turfops`, refused.** With a real
  generated secret the request authenticated, reached the guard, and returned HTTP 500 with the
  refusal naming the database and the fix. Live counts afterwards: 71 visits / 10 customers / 16
  properties / 14 photos — unchanged. So the last line of defence holds even when the caller is
  legitimate and the only thing wrong is the connection string, which is precisely the 1am
  misconfiguration the no-override rule exists for.

The generated secret was reverted to the placeholder immediately afterwards; it existed only for the
duration of that check.

## 4b. Session telemetry now has a retention bound

`sessions` stores `ip_address` and `user_agent` beside a raw bearer token (ADR-0012), and nothing
ever deleted a row — the demo database had accumulated **658**. An expired session cannot
authenticate anyone (`isUsableSession` rejects it on `expires_at`), so what was actually being kept
forever was a record of when a named employee was working, for no purpose anyone chose.

`pruneExpiredSessions` (`src/db/maintenance/prune-sessions.ts`) deletes only rows already past
`expires_at`, using the `sessions_expires_idx` index that existed for this sweep and had no caller.
It runs on the same cron as the demo reset.

It is **not** behind the disposable-database allow-list, deliberately: it is correct and wanted on
the owner's real database, and it can only remove rows that are already unusable. It is also not
`revokeSessionsForUser` (still unwritten), which must kill **live** sessions on a role change — the
opposite predicate, and still listed in § 5 below as outstanding.

Verified by execution on the scratch copy: with 5 rows backdated past expiry, the prune deleted
exactly those 5 and left the 653 live rows alone.

## 4c. Security response headers

Added 2026-12-11. Policy and rationale live in `src/lib/http/security-headers.ts`; this records
the decisions.

- **Two places, split by when the value is known.** `next.config.ts` `headers()` sends the
  static set (`nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, HSTS)
  and `poweredByHeader: false` drops `X-Powered-By`. The **CSP is set in `src/proxy.ts`**,
  because `img-src` must name the `S3_ENDPOINT` origin that presigned photo URLs point at, and
  `headers()` is evaluated at build time. The Docker image is built without secrets, so a
  build-time CSP would block every photo on the VPS.
- **`script-src` allows `'unsafe-inline'`, deliberately.** Next injects inline scripts, so the
  alternative is a per-request nonce, which makes every prerendered public page dynamic. What a
  strict script policy defends against is injected markup, and this app renders no
  user-supplied HTML (the info binder is plain text by design). **Revisit with nonces if rich
  text or any third-party script is ever added.**
- **Geolocation is off** in `Permissions-Policy`. Geofenced arrival capture must turn it on
  (`geolocation=(self)`), or it fails silently.
- **HSTS has no `includeSubDomains` or `preload`.** Both commit every subdomain of the phase-2
  domain, which is the owner's call when that domain exists.
- **Tested:** unit tests on the policy; e2e asserts the headers on a prerendered page, a dynamic
  page, a signed-out redirect and `sw.js`. Every e2e spec also fails on a CSP violation, because
  the browser logs one as a console error. **Not covered locally:** photos loading from R2
  under the CSP, because S3 is unset on the dev machine. Check a property photo after deploy.
- **Vercel preview deployments:** the Vercel toolbar's scripts are foreign, so the CSP blocks
  them on previews. Production does not load the toolbar.

---

## 5. Deliberately NOT hardened in phase 1

Recorded honestly. These are accepted risks for a seeded demo, **not** oversights.

| Not done | Why acceptable now | Exploit if phase 2 ships without it |
|---|---|---|
| Better Auth not wired (`denyAllSessionProvider` stub) | Policy, guards, and tests are complete. **The auth tables exist but do not match the installed library's expected shape** — see ADR-0012 for the exact column spec `bedrock` must apply first | No login at all — blocking, must be done |
| Rate limiting on **paid external calls** (geocoding, email, push) — **PARTIAL as of TURF-019** | Upload routes throttled (20/60s photos, 10/60s binder images); `rate_limits` pruned in the cron. **NOT throttled:** geocoder (zero callers), weather (no adapter), email (not wired). **NOT added:** daily absolute cap (no paid call to cap). Honest: TURF-019 closed the immediate risk (unbounded upload loops) and deferred the speculative controls | An unthrottled geocoding or email endpoint is a billing incident as well as a security hole. **Remaining work:** daily cap and throttle on weather/email/push when those adapters ship. Phase-2 deployment requirement (reverse proxy MUST set `x-forwarded-for`) documented in TURF-019 and belongs beside TURF-052's body-size config |
| Postgres RLS | App-layer guards are the only enforcement | A single missed `where` in a query layer leaks the whole book of business. `bedrock` owns the policies; the role model here is what they key off |
| Session revocation on role change | No admin UI exists to change a role | A demoted office user keeps office access for up to 30 days, because role is denormalised into the session row (TURF-011's "no per-request DB lookup") |
| Audit log of sensitive reads/writes | Demo data | No answer to "who looked at this customer, and when" — the first question in any real incident |
| MFA on the office account | Demo data | One phished password exposes every address, gate code, and payment record |
| ~~Security headers~~ **DONE 2026-12-11** — see § 4c | The premise was wrong: a header scan found Vercel sent NONE of them | — |
| Automated dependency auditing in CI | Small, hand-picked dependency set | A known CVE ships unnoticed — see the pending Next 15 → 16 upgrade for 3 high CVEs in sharp/libvips |
| Backups | Seeded data is regenerable | See below. |

### Must be true before phase 2 goes live

Non-negotiable. `sentinel` **will not sign off** without these:

1. **Automated daily Postgres backups, stored somewhere other than the database host,
   and a restore that has actually been tested end-to-end.**

   > **An untested backup is not a backup.** It is a belief about a file.

   The test is: provision an empty database, restore the most recent automated backup into
   it, and confirm row counts and a spot-checked invoice match production. Record the date it
   was last verified. Re-verify quarterly and after any Postgres major-version change. This
   is the single highest-value reliability item in the project — the failure it prevents is
   losing the operating record of a real business, which no amount of code recovers.
2. Better Auth actually wired, with a real session provider.
3. Rate limiting on every paid external call (geocoding, email, push) — **TURF-019 PARTIAL.**
   Upload routes throttled; `rate_limits` table and pruning shipped. **Remaining:** daily
   absolute cap and throttle on weather/email/push when those adapters ship. Auth endpoints
   covered by Better Auth's own limiter, landing with the wiring (see § 3a). **Phase-2
   deployment requirement:** reverse proxy MUST set `x-forwarded-for` (nginx:
   `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`), or every crew shares one
   bucket and the upload throttle degrades field UX. Same config checklist as TURF-052's
   body-size setting.
4. Postgres RLS policies keyed to the role model in this document.
5. Session revocation on role change and on user disable.
6. MFA on the office account.
7. ~~Security headers: CSP, HSTS, `X-Content-Type-Options`, `frame-ancestors 'none'`.~~ **Done
   2026-12-11** (§ 4c). Phase-2 deployment requirement: the reverse proxy MUST set
   `X-Forwarded-Proto`, or `upgrade-insecure-requests` is never sent.
8. An audit trail for sensitive reads and every write.
9. `npm audit` (or equivalent) in CI, failing on high severity.
10. Every secret rotated off its development value, and object storage confirmed
    non-public.

---

## 6. Verified vs. not verified

Stated plainly, per `sentinel`'s non-negotiable #5.

**Verified in this pass:** the role model and its invariants (637 passing unit tests including
the full role × permission denial matrix); that removing any guard fails the suite
(mutation-tested — deleting the permission check breaks 17 tests); `tsc --noEmit` and
`eslint` clean; no secret present in the repository; `.env` gitignored and `.env.example`
placeholder-only.

**Verified for § 1 layer 3 specifically, by mutation, not by reading:**

- Deleting `assertNoRestrictedFields(viewer.role, day)` from `getTodayForCrew()` fails
  `src/db/queries/visits.redaction.test.ts` → "throws when the assembled crew payload carries a
  money field". The wiring is therefore load-bearing rather than decorative.
- Restoring the old substring pattern in `isRestrictedFinancialField()` fails two tests in the
  same file ("does not throw on totalStops…", "does not throw on a fully populated day…"),
  confirming both that finding 15 was real and that the fix is what prevents it.
- A crew payload carrying money throws; the same payload for an `office` viewer does not.

**Verified for the ADR-0012 auth-schema decision, by execution and by reading:**

- **Executed** `getAuthTables({ emailAndPassword: { enabled: true } })` from
  `@better-auth/core/db` against the installed `better-auth@1.7.1`, and again with
  `rateLimit.storage: 'database'` and our `session.additionalFields`. The required-field lists
  and the `rate_limits` field types in ADR-0012 are that output, not a reading of the docs.
- **Confirmed the additional fields survive:** with `session.additionalFields`, `getAuthTables`
  reports `role` and `assignedCrew` on the session model, so the NOT NULL invariant is
  compatible with the library's shape.
- **Read** `@better-auth/drizzle-adapter/dist/index.mjs:253,301` — `checkMissingFields()` throws
  on every `create`, so the mismatch is a hard failure at first sign-in, not a warning. It keys
  off the Drizzle **property** name, which is why ADR-0012 specifies property names as well as
  SQL columns.
- **Read** `better-auth/dist/cookies/index.mjs:172` — the session cookie is HMAC-signed with
  `AUTH_SECRET`. This is the fact the token-hashing decision turns on.
- **Read** `better-auth/dist/api/routes/password.mjs:75-78,126,157` — the reset secret is in
  `identifier`, and `value` holds the user id. This is how the misplaced hash and the bad unique
  index were found.
- **Read** `better-auth/dist/db/verification-token-storage.mjs:4-13` — `storeIdentifier:
  'hashed'` is SHA-256 + base64url applied on both write and read paths.

**NOT verified:** that Better Auth behaves as configured — it IS installed (`better-auth@^1.7.1`)
and the auth tables DO exist in `drizzle/0000_slice1_core_schema.sql`, **but they do not match
the installed version's expected shape** (ADR-0012) and no session has been round-tripped
through it. Nothing here was executed against a database: the column spec is derived from the
library's own schema output plus reading its query paths, and it stays unverified until a real
sign-in round-trips. In particular the claim "the cookie signature is checked before the
database lookup" is from reading the cookie and session code, not from observing a rejected
forged cookie — that test should exist once the route handler lands. Also not verified: that the six Server Actions in `src/actions/visits.ts` behave correctly
against a real database — each one DOES call `requirePermission` as its first statement, which is
unit-tested, but the action-to-Postgres path has not been executed; that RLS matches this model
(not written); that a backup can be
restored (no backups exist); that the *row query* omits money columns
against a real database — `todays-route.ts` needs Postgres, so its conditional column spread is
verified by reading and by the mapper-level assertion, not by execution. Nothing above should be
read as a claim that the running application is secure — it is a claim that the policy layer is
correct and tested.
