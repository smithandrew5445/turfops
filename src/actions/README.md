# src/actions — Server Actions, the default write path

ADR-0002: Server Actions handle all in-app writes. A crew member tapping "Complete" while
JavaScript is still loading on a bad rural connection still submits, because a Server Action
on a `<form>` goes through native browser form handling. With `fetch`, that tap does nothing.

## Belongs here

One file per feature area, each function marked `'use server'`. An action orchestrates:
authorize → validate → call `domain/` → write via `db/` → revalidate → return `Result<T>`.

## Must NOT import this

`src/domain/**` and `src/db/**`. Actions call inward; the inner layers never call back out.

## Rules — security, non-negotiable

**A Server Action is a public endpoint.** Next.js exposes it as a callable URL and anyone
can invoke it with arbitrary arguments. "The UI only shows this button to the office role"
protects nothing. This is the most commonly missed security boundary in Next.js apps
precisely because the syntax makes the call feel local.

Every action, as its first statements:

1. Re-derive the session server-side. Never trust a client-passed user or role.
2. Authorize for this specific record, not just the role.
3. Validate input with Zod. Parse, don't trust.

Then:

- Return `Promise<Result<T>>` always (ADR-0003). Catch unexpected throws, log them with full
  detail server-side, and return a generic `AppError` — never leak a stack trace, SQL, or
  internal identifier to a client.
- Field mutations carry an **idempotency key**. Five taps at a spinner create one record.
- Crew role cannot read pricing, financials, or the full customer list.
