import type { AppError } from '../result'

// Authorization failures are EXPECTED failures, so they are Result errors, not thrown
// exceptions (ADR-0003 § 1). That is what forces every call site to handle the denial
// branch instead of letting an unauthorized path fall through to the happy case.
export const AUTH_ERROR_CODES = {
  unauthenticated: 'UNAUTHENTICATED',
  forbidden: 'FORBIDDEN',
} as const

// Messages are deliberately identical and vague across roles and permissions. A denial
// that says "office role required" tells an attacker probing a Server Action which role to
// go phish; "financials:read denied" maps out the permission model for free.
const UNAUTHENTICATED_MESSAGE = 'You are signed out. Sign in and try again.'
const FORBIDDEN_MESSAGE = "You don't have access to this."

export function unauthenticatedError(): AppError {
  return { code: AUTH_ERROR_CODES.unauthenticated, message: UNAUTHENTICATED_MESSAGE }
}

export function forbiddenError(): AppError {
  return { code: AUTH_ERROR_CODES.forbidden, message: FORBIDDEN_MESSAGE }
}

export function isAuthError(error: AppError): boolean {
  return (
    error.code === AUTH_ERROR_CODES.unauthenticated || error.code === AUTH_ERROR_CODES.forbidden
  )
}
