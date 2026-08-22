import { CANCEL_REASONS, SKIP_REASONS, type CancelReason, type SkipReason } from '@/domain/visits/status'

// LABELS AND OPTION LISTS for the office scheduling forms. Presentation only — no rules live here.
//
// The values come from src/domain/visits/status.ts rather than being retyped, so a reason added
// there appears in these dropdowns and cannot silently be a value the boundary rejects. The domain
// module owns the enum; this file owns only how it reads to a human.

/**
 * One option in the crew picker.
 *
 * DECLARED HERE, not imported from `src/db/queries/crews.ts`, and that is the lint rule earning its
 * keep rather than a workaround: a component may not import a query module even for a type, because
 * the import is what would later make a stray data fetch in a component compile. The query returns
 * this shape and the components consume it; the view model is the contract between them.
 */
export type CrewOption = {
  id: string
  name: string
}

export const SERVICE_TYPES = [
  'mowing',
  'cleanup_spring',
  'cleanup_fall',
  'snow',
  'landscape',
  'treatment',
] as const
export type ServiceType = (typeof SERVICE_TYPES)[number]

export const SERVICE_TYPE_LABEL: Record<ServiceType, string> = {
  mowing: 'Mowing',
  cleanup_spring: 'Spring cleanup',
  cleanup_fall: 'Fall cleanup',
  snow: 'Snow push',
  landscape: 'Landscape',
  treatment: 'Treatment',
}

/** Trade phrasing, not enum-speak. The office reads "Rain", never "snow_below_trigger". */
export const SKIP_REASON_LABEL: Record<SkipReason, string> = {
  rain: 'Rain',
  snow_below_trigger: 'Accumulation below trigger depth',
  equipment_failure: 'Equipment failure',
  customer_request: 'Customer asked us to move it',
  gate_locked_no_access: 'Gate locked — no access',
  unsafe_conditions: 'Unsafe conditions',
}

export const CANCEL_REASON_LABEL: Record<CancelReason, string> = {
  customer_canceled_service: 'Customer canceled the service',
  scheduling_error: 'We booked it wrong',
  crew_unavailable: 'Crew unavailable',
  duplicate: 'Duplicate — already booked',
  converted_to_different_service: 'Became a different service',
}

/**
 * THE REASONS WHOSE BILLABILITY THE OPERATOR MUST ANSWER.
 *
 * Mirrors `BILLABILITY_IS_CALLERS_CHOICE` in the domain module, which is not exported. This list
 * decides only whether the form SHOWS the billable question; the domain layer is what rejects a
 * missing answer, so a drift here is a worse prompt rather than a wrong charge. Kept in sync by
 * `visit-form-view-model.test.ts`, which asserts the split against the domain's own
 * `isSkipReasonBillable`.
 */
export const REASONS_NEEDING_BILLABILITY = [
  'customer_request',
  'gate_locked_no_access',
] as const satisfies readonly SkipReason[]

export function needsBillabilityAnswer(reason: SkipReason): boolean {
  return (REASONS_NEEDING_BILLABILITY as readonly SkipReason[]).includes(reason)
}

export { CANCEL_REASONS, SKIP_REASONS }
export type { CancelReason, SkipReason }
