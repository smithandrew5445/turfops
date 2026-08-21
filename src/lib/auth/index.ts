// Policy surface for authorization. Framework-free by design (src/lib rules), so tests and
// src/domain/ can import it. The server-side guards that actually read a cookie live in
// src/auth/guard.ts and are what a Server Action calls.

export type { Permission, Role, VisitScope } from './roles'
export {
  CREW_FORBIDDEN_PERMISSIONS,
  ENABLED_ROLES,
  PERMISSIONS,
  ROLES,
  ROLE_PERMISSIONS,
  assertNoRestrictedFields,
  can,
  canAll,
  canByName,
  isEnabledRole,
  isPermission,
  isRestrictedFinancialField,
  isRole,
  permissionsFor,
  stripRestrictedFields,
  visitScopeFor,
} from './roles'

export type { Session } from './session'
export { isUsableSession } from './session'

export type { Authorized, AuthzOptions } from './authorize'
export {
  authorizeAllPermissions,
  authorizePermission,
  authorizeRole,
  authorizeSession,
} from './authorize'

export { AUTH_ERROR_CODES, forbiddenError, isAuthError, unauthenticatedError } from './errors'

export type { RouteAccess } from './route-policy'
export { ROLE_HOME, isPublicPath, redirectTargetFor, routeAccessFor } from './route-policy'
