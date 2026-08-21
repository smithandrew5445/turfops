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
gets a sign-in page instead of an error boundary, and it is currently inert behind
`IS_AUTH_WIRED` because no sign-in route exists yet. Role redirects live in the layouts, where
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
- Session **tokens are stored hashed** (SHA-256) in `sessions.token_hash`. A leaked database
  dump then does not hand an attacker a set of live sessions.
- Password hashes and OAuth tokens live on `accounts`, never on `users`, so a query selecting
  a user for display cannot serialize a credential into a Server Component payload.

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

## 5. Deliberately NOT hardened in phase 1

Recorded honestly. These are accepted risks for a seeded demo, **not** oversights.

| Not done | Why acceptable now | Exploit if phase 2 ships without it |
|---|---|---|
| Better Auth not wired (`denyAllSessionProvider` stub) | Policy, guards, and tests are complete; the library is one file away (`src/auth/README.md`) | No login at all — blocking, must be done |
| Rate limiting on auth endpoints | No real accounts exist | Unthrottled credential stuffing against the owner's login; also an unmetered cost path |
| Postgres RLS | App-layer guards are the only enforcement | A single missed `where` in a query layer leaks the whole book of business. `bedrock` owns the policies; the role model here is what they key off |
| Session revocation on role change | No admin UI exists to change a role | A demoted office user keeps office access for up to 30 days, because role is denormalised into the session row (TURF-011's "no per-request DB lookup") |
| Audit log of sensitive reads/writes | Demo data | No answer to "who looked at this customer, and when" — the first question in any real incident |
| MFA on the office account | Demo data | One phished password exposes every address, gate code, and payment record |
| Security headers (CSP, HSTS, frame-ancestors) | Vercel defaults suffice for a demo | Clickjacking and XSS have no second line of defence |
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
3. Rate limiting on `/api/auth/**` and on every paid external call (geocoding, email, push).
4. Postgres RLS policies keyed to the role model in this document.
5. Session revocation on role change and on user disable.
6. MFA on the office account.
7. Security headers: CSP, HSTS, `X-Content-Type-Options`, `frame-ancestors 'none'`.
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

**NOT verified:** that Better Auth behaves as configured — it IS installed (`better-auth@^1.7.1`)
and the auth tables DO exist in `drizzle/0000_slice1_core_schema.sql`, but no session has been
round-tripped through it; that the six Server Actions in `src/actions/visits.ts` behave correctly
against a real database — each one DOES call `requirePermission` as its first statement, which is
unit-tested, but the action-to-Postgres path has not been executed; that RLS matches this model
(not written); that a backup can be
restored (no backups exist); that the *row query* omits money columns
against a real database — `todays-route.ts` needs Postgres, so its conditional column spread is
verified by reading and by the mapper-level assertion, not by execution. Nothing above should be
read as a claim that the running application is secure — it is a claim that the policy layer is
correct and tested.
