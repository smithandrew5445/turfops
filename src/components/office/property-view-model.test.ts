// The crew-facing no-salt line (TURF-028 (a), domain-rules § 6.1).
//
// WHY THIS DESERVES ITS OWN FILE. `noSaltNoteBody` is called from two query modules — the office
// property record and the crew route stop — and its whole reason for existing is that those two must
// not drift. Testing it only through each caller would leave the shared contract itself unasserted,
// and the way this breaks is not an exception: it is one screen promising sand while the other
// forbids everything, which reads as correct on both.

import { describe, expect, it } from 'vitest'

import { NO_SALT_ALTERNATIVES } from '@/actions/properties.schema'

import { noSaltNoteBody } from './property-view-model'

describe('noSaltNoteBody', () => {
  it('leads with the prohibition for every alternative', () => {
    // The permission is the new half, but it is a SECOND sentence, never a replacement. "NO SALT" in
    // caps at the front is what makes a driver stop and read at 4am; burying it behind "sand is OK"
    // turns the loudest note on the screen into a permission slip.
    for (const value of NO_SALT_ALTERNATIVES) {
      expect(noSaltNoteBody(value)).toMatch(/^NO SALT at this property\./)
    }
  })

  it('never returns the same text for two different alternatives', () => {
    // If two branches collapse, the column is being stored and ignored — which is worse than not
    // having it, because the office would see a permission it believes reached the crew.
    const bodies = NO_SALT_ALTERNATIVES.map(noSaltNoteBody)
    expect(new Set(bodies).size).toBe(NO_SALT_ALTERNATIVES.length)
  })

  it('states an affirmative permission wherever one exists', () => {
    expect(noSaltNoteBody('sand_or_grit_ok')).toMatch(/is OK/)
    expect(noSaltNoteBody('pet_safe_deicer_ok')).toMatch(/is OK/)
    expect(noSaltNoteBody('customer_supplies_own')).toMatch(/their own product/i)
  })

  it('claims no permission when there is none', () => {
    // 'none' is the only honest use of "traction material only" — it was the old text for ALL FOUR
    // cases, which made it a false instruction on three of them.
    const body = noSaltNoteBody('none')
    expect(body).toMatch(/traction material only/i)
    expect(body).not.toMatch(/is OK/)
  })

  it('tells the crew where the customer keeps their own product', () => {
    // A product left in the garage that nobody thinks to look for is the same outcome as no product.
    expect(noSaltNoteBody('customer_supplies_own')).toMatch(/garage/i)
  })

  it('never implies the crew agreed to anything', () => {
    // ADR-0016: this is DISPLAY, not consent. Wording that reads as an undertaking is how a display
    // string becomes an evidentiary claim about a tap nobody made.
    for (const value of NO_SALT_ALTERNATIVES) {
      expect(noSaltNoteBody(value)).not.toMatch(/acknowledge|agree|confirm|I understand/i)
    }
  })
})
