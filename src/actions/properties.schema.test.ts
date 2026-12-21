// Boundary-parse tests for the property write path (TURF-002, TURF-010).
//
// These need no session, no database and no request — which is exactly why the schemas are exported
// separately from the actions. Every test here is a validation failure or a normalisation an
// operator can actually cause by typing.
//
// THE NEWLINE TESTS ARE THE POINT. TURF-002's criterion is "notes support multi-line text (newlines
// preserved)", and it is the one criterion a form can silently break — the field screen renders the
// note with `white-space: pre-line`, so a note that arrived collapsed looks like a note the operator
// typed as a paragraph rather than a bug. Nothing else in the app would catch it.

import { describe, expect, it } from 'vitest'

import { properties } from '@/db/schema/properties'

import {
  NO_SALT_ALTERNATIVES,
  NO_SALT_ALTERNATIVE_LABEL,
  PROPERTY_TYPES,
  createPropertySchema,
  fieldErrorsFrom,
  updateCrewNotesSchema,
  updatePropertySchema,
} from './properties.schema'

const CUSTOMER_ID = '3f1c0b0e-7b3a-4c2a-8d1e-9a0b1c2d3e4f'
const PROPERTY_ID = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d'

/** The minimum a create needs: an account and an address. Everything else is genuinely optional,
 *  which is itself asserted below. */
function validCreate(overrides: Record<string, unknown> = {}) {
  return {
    customerId: CUSTOMER_ID,
    addressLine1: '1418 Kestrel Ridge Ln',
    city: 'Larkhaven',
    state: 'IN',
    postalCode: '46074',
    ...overrides,
  }
}

function errorsFor(input: Record<string, unknown>): Record<string, string> {
  const parsed = createPropertySchema.safeParse(input)
  if (parsed.success) throw new Error('Expected the parse to fail.')
  return fieldErrorsFrom(parsed.error)
}

describe('PROPERTY_TYPES', () => {
  // The array is restated from the Drizzle enum because `@/db/*` is off-limits from the schema
  // module by the layering rule. This is what keeps the duplication checked rather than trusted —
  // adding a property type to the migration without adding it here would fail HERE, not in
  // production as a rejected save.
  it('matches the property_type enum in the database schema', () => {
    expect([...PROPERTY_TYPES].sort()).toEqual([...properties.type.enumValues].sort())
  })
})

describe('NO_SALT_ALTERNATIVES', () => {
  // Same reasoning as PROPERTY_TYPES: restated across the layering boundary, so the duplication has
  // to be checked. Adding a fifth alternative to the migration and not here would be accepted by
  // Postgres and rejected by the form, with the operator seeing "Choose what the crew may use
  // instead." against a value they picked from our own list.
  it('matches the no_salt_alternative enum in the database schema', () => {
    expect([...NO_SALT_ALTERNATIVES].sort()).toEqual(
      [...properties.noSaltAlternative.enumValues].sort(),
    )
  })

  it('gives every value an office-facing label', () => {
    // A missing key renders an empty <option> — selectable, silently storing a value the operator
    // never read.
    for (const value of NO_SALT_ALTERNATIVES) {
      expect(NO_SALT_ALTERNATIVE_LABEL[value]).toBeTruthy()
    }
  })
})

describe('the no-salt alternative (TURF-028 (a))', () => {
  it('defaults to none when the select is absent', () => {
    // `formData.get` returns null for an absent key, which is why the field is `.nullish()` and not
    // `.optional()` — the same defect that made `type` reject creates the operator never saw.
    const parsed = createPropertySchema.parse(validCreate())
    expect(parsed.noSaltAlternative).toBe('none')
  })

  it('accepts an alternative when the no-salt flag is set', () => {
    const parsed = createPropertySchema.parse(
      validCreate({ isNoSalt: 'on', noSaltAlternative: 'sand_or_grit_ok' }),
    )
    expect(parsed).toMatchObject({ isNoSalt: true, noSaltAlternative: 'sand_or_grit_ok' })
  })

  it('accepts a no-salt property with no alternative — a true prohibition', () => {
    const parsed = createPropertySchema.parse(validCreate({ isNoSalt: 'on' }))
    expect(parsed).toMatchObject({ isNoSalt: true, noSaltAlternative: 'none' })
  })

  it('rejects an alternative without the flag, and blames the select', () => {
    // Mirrors `properties_no_salt_alternative_needs_flag`. Checked here as well as in Postgres so
    // the operator gets a correctable field error rather than ADR-0003's "something went wrong" —
    // the constraint is the guarantee, this is the message.
    const errors = errorsFor(validCreate({ noSaltAlternative: 'pet_safe_deicer_ok' }))
    expect(errors.noSaltAlternative).toMatch(/no salt/i)
  })

  it('rejects unticking no-salt while an alternative stands — the edit-form case', () => {
    // The one path an operator actually reaches: the property already permits sand, and they clear
    // the flag without clearing the permission.
    const parsed = updatePropertySchema.safeParse({
      ...validCreate({ isNoSalt: 'false', noSaltAlternative: 'sand_or_grit_ok' }),
      id: PROPERTY_ID,
    })
    expect(parsed.success).toBe(false)
  })

  it('rejects a value outside the enum', () => {
    expect(errorsFor(validCreate({ isNoSalt: 'on', noSaltAlternative: 'salt_is_fine' }))
      .noSaltAlternative).toMatch(/choose/i)
  })
})

describe('createPropertySchema — the required minimum', () => {
  it('accepts an account and an address alone', () => {
    const parsed = createPropertySchema.safeParse(validCreate())
    expect(parsed.success).toBe(true)
  })

  it('defaults an unspecified type to residential, matching the column default', () => {
    const parsed = createPropertySchema.parse(validCreate())
    expect(parsed.type).toBe('residential')
  })

  it('accepts an explicitly NULL type, which is what an absent FormData key is', () => {
    // REGRESSION. `formData.get('type')` returns null for an absent key, not undefined, so the
    // first version's `.optional()` rejected an entire create with "Choose what kind of place this
    // is." against a field the operator never touched. Three submitPropertyForm tests caught it.
    expect(createPropertySchema.parse(validCreate({ type: null })).type).toBe('residential')
    expect(createPropertySchema.parse(validCreate({ type: undefined })).type).toBe('residential')
  })

  it('still rejects a type that is not one of the four', () => {
    expect(errorsFor(validCreate({ type: 'farmland' })).type).toMatch(/kind of place/i)
  })

  it('leaves every optional field null rather than empty string', () => {
    // The distinction is load-bearing: '' would satisfy a `not null` column and make "no gate
    // details recorded" indistinguishable from "recorded as nothing".
    const parsed = createPropertySchema.parse(validCreate())
    expect(parsed.crewNotes).toBeNull()
    expect(parsed.gateDetails).toBeNull()
    expect(parsed.turfAreaSqft).toBeNull()
    expect(parsed.estimatedServiceMinutes).toBeNull()
    expect(parsed.label).toBeNull()
  })

  it('defaults all three high-stakes flags to false when their checkboxes are absent', () => {
    // An unchecked checkbox sends no key at all. Defaulting to true would flag every new property.
    const parsed = createPropertySchema.parse(validCreate())
    expect(parsed.requiresAccessCode).toBe(false)
    expect(parsed.hasAnimalWarning).toBe(false)
    expect(parsed.isNoSalt).toBe(false)
  })

  it('reads any present checkbox value as checked, and an explicit "false" as unchecked', () => {
    expect(createPropertySchema.parse(validCreate({ isNoSalt: 'on' })).isNoSalt).toBe(true)
    expect(createPropertySchema.parse(validCreate({ isNoSalt: 'false' })).isNoSalt).toBe(false)
    expect(createPropertySchema.parse(validCreate({ isNoSalt: '' })).isNoSalt).toBe(false)
  })

  it('rejects a missing account with a message naming the account', () => {
    expect(errorsFor(validCreate({ customerId: '' })).customerId).toMatch(/customer/i)
  })

  it('rejects a whitespace-only street address', () => {
    // Trimmed BEFORE the length check, or `properties_address_not_blank` fires as an unreadable
    // constraint violation instead of an inline message (ADR-0003).
    expect(errorsFor(validCreate({ addressLine1: '   ' })).addressLine1).toMatch(/required/i)
  })

  it('trims the ends of a street address', () => {
    expect(createPropertySchema.parse(validCreate({ addressLine1: '  1418 Kestrel Ridge Ln  ' }))
      .addressLine1).toBe('1418 Kestrel Ridge Ln')
  })
})

describe('the address format rules TURF-010 asks for', () => {
  it('upper-cases a lowercase state code, so "in" and "IN" are one state', () => {
    expect(createPropertySchema.parse(validCreate({ state: 'in' })).state).toBe('IN')
  })

  it('rejects a spelled-out state name', () => {
    expect(errorsFor(validCreate({ state: 'Indiana' })).state).toMatch(/two-letter/i)
  })

  it('accepts a five-digit ZIP and a ZIP+4', () => {
    expect(createPropertySchema.parse(validCreate({ postalCode: '46074' })).postalCode).toBe('46074')
    expect(createPropertySchema.parse(validCreate({ postalCode: '46074-1234' })).postalCode).toBe(
      '46074-1234',
    )
  })

  it('rejects a four-digit ZIP and a non-US postcode', () => {
    expect(errorsFor(validCreate({ postalCode: '4607' })).postalCode).toMatch(/five-digit/i)
    expect(errorsFor(validCreate({ postalCode: 'M4B 1B3' })).postalCode).toMatch(/five-digit/i)
  })

  it('does not require or produce any coordinate — geocoding is deferred (TURF-010, ADR-0007)', () => {
    const parsed = createPropertySchema.parse(validCreate())
    // The four geocode columns move as one unit under `properties_geocode_complete`, so a schema
    // that emitted a latitude and no `geocoded_at` would produce a constraint violation on save.
    expect(parsed).not.toHaveProperty('latitude')
    expect(parsed).not.toHaveProperty('longitude')
    expect(parsed).not.toHaveProperty('geocodedAt')
    expect(parsed).not.toHaveProperty('geocodeSource')
  })
})

describe('turf area and the service-time estimate — job-costing inputs', () => {
  it('parses whole numbers from the strings an input yields', () => {
    const parsed = createPropertySchema.parse(
      validCreate({ turfAreaSqft: '8400', estimatedServiceMinutes: '45' }),
    )
    expect(parsed.turfAreaSqft).toBe(8400)
    expect(parsed.estimatedServiceMinutes).toBe(45)
  })

  it('treats an empty string as "not measured", not as zero', () => {
    // Zero is not a small lawn; it is the absence of a measurement, and `z.coerce.number()` would
    // have turned '' into 0 and tripped `properties_turf_area_positive`.
    const parsed = createPropertySchema.parse(
      validCreate({ turfAreaSqft: '', estimatedServiceMinutes: '' }),
    )
    expect(parsed.turfAreaSqft).toBeNull()
    expect(parsed.estimatedServiceMinutes).toBeNull()
  })

  it('rejects zero, mirroring the positive-only check constraints', () => {
    expect(errorsFor(validCreate({ turfAreaSqft: '0' })).turfAreaSqft).toMatch(/more than zero/i)
    expect(
      errorsFor(validCreate({ estimatedServiceMinutes: '0' })).estimatedServiceMinutes,
    ).toMatch(/more than zero/i)
  })

  it('rejects a thousands separator rather than silently reading 8,400 as 8', () => {
    expect(errorsFor(validCreate({ turfAreaSqft: '8,400' })).turfAreaSqft).toMatch(/whole square feet/i)
  })

  it('rejects a unit suffix typed into the minutes field', () => {
    expect(
      errorsFor(validCreate({ estimatedServiceMinutes: '45 min' })).estimatedServiceMinutes,
    ).toMatch(/whole minutes/i)
  })

  it('rejects a service estimate longer than a day, and an implausible turf area', () => {
    expect(
      errorsFor(validCreate({ estimatedServiceMinutes: '2000' })).estimatedServiceMinutes,
    ).toMatch(/implausibly large/i)
    expect(errorsFor(validCreate({ turfAreaSqft: '99000000' })).turfAreaSqft).toMatch(
      /implausibly large/i,
    )
  })

  it('rejects a negative and a decimal, both of which an input can produce', () => {
    expect(errorsFor(validCreate({ turfAreaSqft: '-100' })).turfAreaSqft).toBeDefined()
    expect(errorsFor(validCreate({ turfAreaSqft: '8400.5' })).turfAreaSqft).toBeDefined()
  })
})

describe('crew notes — multi-line, newlines preserved (TURF-002)', () => {
  const NOTE = 'Gate code 4417# on the side panel\n\nDog is friendly but escapes'

  it('preserves interior newlines and the blank line between paragraphs', () => {
    expect(createPropertySchema.parse(validCreate({ crewNotes: NOTE })).crewNotes).toBe(NOTE)
  })

  it('normalises the CRLF a browser textarea submits to plain LF', () => {
    // A browser normalises textarea line breaks to \r\n on submit. Left alone, `crew_notes` would be
    // two different shapes depending on whether a row came from the seed or from this form — and a
    // stray \r is invisible in a `pre-line` render, so nobody would ever notice (TURF-025 wants
    // this column queryable).
    const submitted = 'Gate code 4417#\r\n\r\nDog escapes\r'
    expect(createPropertySchema.parse(validCreate({ crewNotes: submitted })).crewNotes).toBe(
      'Gate code 4417#\n\nDog escapes',
    )
  })

  it('trims the ends of the whole note without touching the middle', () => {
    expect(createPropertySchema.parse(validCreate({ crewNotes: `\n  ${NOTE}  \n` })).crewNotes).toBe(
      NOTE,
    )
  })

  it('treats a note of only whitespace as no note at all', () => {
    expect(createPropertySchema.parse(validCreate({ crewNotes: '  \n\n  ' })).crewNotes).toBeNull()
  })

  it('preserves newlines in the other free-text columns too', () => {
    // Obstacles and slope notes are read on the same field screen and are lists just as often as
    // the crew notes are ("septic lids\nirrigation heads\ntree ring").
    const parsed = createPropertySchema.parse(
      validCreate({ obstacles: 'Septic lids\nIrrigation heads', slopeNotes: 'Back slope\nNo rider' }),
    )
    expect(parsed.obstacles).toBe('Septic lids\nIrrigation heads')
    expect(parsed.slopeNotes).toBe('Back slope\nNo rider')
  })

  it('rejects a note past the size cap with a readable message rather than truncating it', () => {
    // Truncation would silently drop the last line of a laminated card, which is the failure mode
    // that gets a crew standing at a gate.
    const errors = errorsFor(validCreate({ crewNotes: 'x'.repeat(4_001) }))
    expect(errors.crewNotes).toMatch(/too long/i)
  })
})

describe('where not to pile snow (TURF-037)', () => {
  it('keeps the property’s own words, line breaks included', () => {
    const text = 'Septic field — east lawn\nHydrant at the curb'
    expect(
      createPropertySchema.parse(validCreate({ snowPileRestrictions: text })).snowPileRestrictions,
    ).toBe(text)
  })

  it('stores blank as null, because blank text would raise the flag with nothing to read', () => {
    // Matches `properties_snow_pile_restrictions_not_blank`: the presence of text IS the flag.
    expect(
      createPropertySchema.parse(validCreate({ snowPileRestrictions: '  \n ' })).snowPileRestrictions,
    ).toBeNull()
  })

  it('treats an absent key as no restriction, so a trimmed no-JS form saves', () => {
    expect(createPropertySchema.parse(validCreate()).snowPileRestrictions).toBeNull()
  })

  it('refuses an essay, with a message against the field', () => {
    expect(errorsFor(validCreate({ snowPileRestrictions: 'x'.repeat(1_001) }))).toHaveProperty(
      'snowPileRestrictions',
    )
  })
})

describe('updatePropertySchema', () => {
  it('requires a property id', () => {
    const parsed = updatePropertySchema.safeParse(validCreate())
    expect(parsed.success).toBe(false)
  })

  it('rejects an id that is not a uuid, so a hand-made POST gets a field error not a 500', () => {
    const parsed = updatePropertySchema.safeParse(validCreate({ id: 'not-a-uuid' }))
    if (parsed.success) throw new Error('Expected the parse to fail.')
    expect(fieldErrorsFrom(parsed.error).id).toMatch(/valid id/i)
  })

  it('applies exactly the same field rules as create, so neither path is the lenient one', () => {
    const parsed = updatePropertySchema.safeParse(
      validCreate({ id: PROPERTY_ID, state: 'Indiana' }),
    )
    if (parsed.success) throw new Error('Expected the parse to fail.')
    expect(fieldErrorsFrom(parsed.error).state).toMatch(/two-letter/i)
  })
})

describe('updateCrewNotesSchema — the inline editor', () => {
  it('accepts an id and a note and nothing else', () => {
    const parsed = updateCrewNotesSchema.parse({
      id: PROPERTY_ID,
      crewNotes: 'Gate code 4417#\nDog escapes',
    })
    expect(parsed).toEqual({ id: PROPERTY_ID, crewNotes: 'Gate code 4417#\nDog escapes' })
  })

  it('cannot carry any other column, so an inline save can never blank the address', () => {
    // The whole reason this schema exists rather than reusing updatePropertySchema. A two-field
    // write has no address to fail to echo back.
    const parsed = updateCrewNotesSchema.parse({
      id: PROPERTY_ID,
      crewNotes: 'note',
      addressLine1: 'attacker overwrite',
      isNoSalt: 'on',
    })
    expect(parsed).not.toHaveProperty('addressLine1')
    expect(parsed).not.toHaveProperty('isNoSalt')
  })

  it('parses an emptied textarea to null, because clearing a stale gate code is allowed', () => {
    // A gate code the homeowner has changed is worse than none: a crew that trusts it stops looking
    // for the real answer.
    expect(updateCrewNotesSchema.parse({ id: PROPERTY_ID, crewNotes: '' }).crewNotes).toBeNull()
  })

  it('rejects a missing id rather than updating an arbitrary row', () => {
    expect(updateCrewNotesSchema.safeParse({ crewNotes: 'note' }).success).toBe(false)
  })
})

describe('fieldErrorsFrom', () => {
  it('keeps the FIRST message per field, so one input shows one error', () => {
    const errors = errorsFor(validCreate({ state: '', postalCode: 'nope' }))
    expect(Object.keys(errors)).toEqual(expect.arrayContaining(['state', 'postalCode']))
    expect(typeof errors.state).toBe('string')
  })

  it('files a whole-object issue under _form rather than dropping it', () => {
    const parsed = createPropertySchema.safeParse('not an object')
    if (parsed.success) throw new Error('Expected the parse to fail.')
    expect(fieldErrorsFrom(parsed.error)._form).toBeDefined()
  })
})
