# ADR-0003: Error handling strategy

Date: 2026-08-20
Status: Accepted

## Context

Four kinds of failure occur in this app and they need genuinely different treatment.
Treating them uniformly produces either swallowed bugs or an unusable field app.

The costly failure mode to design against: **an invoice that looks sent and was not.**

## Decision

### 1. Expected failures — return a `Result`

Validation failures, a QuickBooks customer not matching, a suspended account blocking
work. These are return values, not exceptions:

```ts
type Result<T> =
  | { ok: true; data: T }
  | { ok: false; error: AppError }

type AppError = {
  code: string                       // 'VALIDATION_FAILED' | 'QB_CUSTOMER_NOT_FOUND' | ...
  message: string                    // safe to show a user
  fields?: Record<string, string>    // inline form errors
}
```

Every Server Action returns `Result<T>`. TypeScript then forces the UI to handle the
failure branch — it cannot be silently ignored.

Defined once in `src/lib/result.ts`.

### 2. Unexpected failures — let them throw

A dead database connection, a null where none should exist. Do **not** wrap these in
`Result`; catching them hides bugs. They reach a Next.js `error.tsx` boundary, are logged
with full detail server-side, and show the user a generic message with a retry path.
Never leak a stack trace, SQL, or internal identifiers to a client.

### 3. Field-app failures — queue, never fail

A crew member completing a visit on a dead connection must never see an error. The write
goes to local storage, the UI updates optimistically, and a banner shows honest sync state.

- **Idempotency keys on every field mutation.** A crew member tapping "Complete" five times
  at a spinner creates one record, not five.
- **Sync status is always visible** ("2 updates queued"). A silent queue that later fails is
  worse than an error.

### 4. Integration failures — record and retry

QuickBooks will fail. Each attempt is persisted with its error, retried with backoff, and
surfaced in the UI as an actionable state (see the failed-sync wireframe). Retries must be
idempotent so a retry cannot create a duplicate invoice.

**Never silently swallow an integration failure.**

### Layer responsibilities

| Layer | Responsibility |
|---|---|
| `domain/` | Returns `Result`. Knows nothing about HTTP. |
| `actions/` | Validates input, catches unexpected throws, returns `Result` to the UI. |
| `components/` | Renders errors — inline for field-level, banner for operation-level. |
| `adapters/` | Translates vendor errors into our own `AppError` codes. A QuickBooks error shape never reaches our UI. |

## Consequences

- Two error mechanisms coexist (`Result` and thrown exceptions). The split is deliberate
  and must be understood: expected failures return, bugs throw.
- Every Action signature is `Promise<Result<T>>`, which is more verbose than throwing.
  Accepted for the compile-time guarantee that failures are handled.

## Rejected

- **A global error-toast system.** Errors should surface where the user was working, not in
  a screen corner. Revisit if a second use case appears.
- **Wrapping everything in try/catch.** Hides bugs behind generic messages.
