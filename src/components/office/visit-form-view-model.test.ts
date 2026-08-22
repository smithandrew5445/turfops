import { describe, expect, it } from 'vitest'

import {
  CANCEL_REASONS,
  SKIP_REASONS,
  isSkipReasonBillable,
} from '@/domain/visits/status'
import {
  CANCEL_REASON_LABEL,
  SERVICE_TYPES,
  SERVICE_TYPE_LABEL,
  SKIP_REASON_LABEL,
  needsBillabilityAnswer,
} from './visit-form-view-model'

// These tests exist for ONE failure: a reason added to the domain enum and not to this file. That
// is not hypothetical — the whole reason the schemas import `SKIP_REASONS` rather than retyping it
// is that a divergent copy silently rejects a value the UI offers. A label map is the one place the
// same drift can happen without a type error, because `Record<SkipReason, string>` catches a MISSING
// key but the billability split below is a hand-written subset that does not.

describe('label maps cover every enum value', () => {
  it.each(SKIP_REASONS)('labels the skip reason %s', (reason) => {
    expect(SKIP_REASON_LABEL[reason]).toBeTruthy()
    // Enum-speak leaking into the office UI: the operator reads "Rain", never "snow_below_trigger".
    expect(SKIP_REASON_LABEL[reason]).not.toContain('_')
  })

  it.each(CANCEL_REASONS)('labels the cancel reason %s', (reason) => {
    expect(CANCEL_REASON_LABEL[reason]).toBeTruthy()
    expect(CANCEL_REASON_LABEL[reason]).not.toContain('_')
  })

  it.each(SERVICE_TYPES)('labels the service type %s', (serviceType) => {
    expect(SERVICE_TYPE_LABEL[serviceType]).toBeTruthy()
    expect(SERVICE_TYPE_LABEL[serviceType]).not.toContain('_')
  })
})

describe('needsBillabilityAnswer agrees with the domain layer', () => {
  // THE ASSERTION THAT MATTERS. The form asks the billability question for exactly the reasons whose
  // billability the domain layer refuses to default (resolveSkip), and `isSkipReasonBillable` is the
  // domain's own predicate for "this reason is not automatically unbillable". If they disagree, the
  // form either asks a question that is ignored or omits one the server will reject — and the second
  // is a dead end the operator cannot get out of.
  it.each(SKIP_REASONS)('%s', (reason) => {
    expect(needsBillabilityAnswer(reason)).toBe(isSkipReasonBillable(reason))
  })

  it('asks for rain nothing, because rain is never billable', () => {
    // Named explicitly rather than left to the loop: billing a customer for rain loses the account,
    // and this is the case most likely to be "simplified" into a default someday.
    expect(needsBillabilityAnswer('rain')).toBe(false)
    expect(needsBillabilityAnswer('customer_request')).toBe(true)
    expect(needsBillabilityAnswer('gate_locked_no_access')).toBe(true)
  })
})
