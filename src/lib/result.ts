// ADR-0003: expected failures are return values, not exceptions. Every Server Action
// returns Result<T> so TypeScript forces the UI to handle the failure branch. Unexpected
// failures (dead connection, impossible null) are NOT wrapped here — they throw and reach
// an error.tsx boundary, because catching them hides bugs.

export type AppError = {
  code: string // 'VALIDATION_FAILED' | 'QB_CUSTOMER_NOT_FOUND' | ...
  message: string // safe to show a user
  fields?: Record<string, string> // inline form errors
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: AppError }

export function ok<T>(data: T): Result<T> {
  return { ok: true, data }
}

export function err<T = never>(error: AppError): Result<T> {
  return { ok: false, error }
}
