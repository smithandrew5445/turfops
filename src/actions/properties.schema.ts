import { z } from 'zod'

// Zod schemas for the property write path, colocated with the actions that parse them
// (TURF-002, TURF-010).
//
// PARSE, DON'T TRUST. A Server Action is a public endpoint (ADR-0002): every argument arrives from
// a hostile caller, including the ones the UI "would only ever" send. The type picker offers four
// options and the parse below is what actually stops a fifth.
//
// The schemas are exported separately from the actions so a test can exercise every validation
// failure without a session, a database, or a request.
//
// THERE IS NO MONEY IN THIS FILE, and that is a fact about the table rather than an omission:
// `properties` carries no money column at all (pricing lives on agreements and visits). So no
// `dollarsToMicros`, no `formatMicros`, no rate. If a money field ever lands on a property, it
// gets a `*Micros` name and goes through src/lib/money.ts (ADR-0005).

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

const uuidField = (label: string) =>
  z
    .string({ message: `${label} is required.` })
    .trim()
    .regex(UUID, `${label} is not a valid id.`)

/** A trimmed, non-empty string. Trimmed BEFORE the length check, because "   " is a blank street
 *  address that `properties_address_not_blank` would reject with an unreadable constraint error. */
const requiredText = (label: string, max = 200) =>
  z
    .string({ message: `${label} is required.` })
    .trim()
    .min(1, `${label} is required.`)
    .max(max, `${label} is too long.`)

/** Optional free text. '' from an untouched input means "not recorded", which is a different fact
 *  from a value of zero length — the column is nullable and stays null. */
const optionalText = (max = 200) =>
  z
    .string()
    .trim()
    .max(max, 'That value is too long.')
    .transform((value) => (value === '' ? null : value))
    .nullish()
    .transform((value) => value ?? null)

/**
 * MULTI-LINE FREE TEXT WITH NEWLINES PRESERVED — the acceptance criterion of TURF-002, and the
 * reason this is not `optionalText`.
 *
 * Two things happen here and nothing else:
 *
 *  1. CRLF IS NORMALISED TO LF. A browser submits a `<textarea>` with `\r\n` line breaks (the
 *     HTML form-submission spec's normalize-newlines step), so a note typed on the office desktop
 *     would otherwise be stored with carriage returns the seeded rows do not have. The field
 *     screen renders these with `white-space: pre-line`, where a stray `\r` is invisible — which
 *     is exactly why it would never get noticed and would quietly make `crew_notes` two different
 *     shapes depending on who wrote the row (TURF-025 wants this column queryable).
 *
 *  2. THE ENDS ARE TRIMMED, THE MIDDLE IS NOT. `.trim()` only ever strips the ends of the whole
 *     string, so "gate code 4417\n\ndog escapes" survives intact including the blank line. A
 *     per-line trim or a whitespace collapse would silently reflow the laminated card into a
 *     paragraph, and a collapsed note is unreadable at arm's length in sunlight.
 *
 * NO LINE-COUNT OR LENGTH-SHAPE RULE beyond the size cap. The owner writing six short lines and
 * the owner writing one long sentence are both right; this column is the paper in the truck and no
 * format is imposed on it.
 */
const multilineNotes = (max = 4_000) =>
  z
    .string()
    .transform((value) => value.replace(/\r\n?/g, '\n'))
    .refine((value) => value.length <= max, `That note is too long — keep it under ${max} characters.`)
    .transform((value) => {
      const trimmed = value.trim()
      return trimmed === '' ? null : trimmed
    })
    .nullish()
    .transform((value) => value ?? null)

/**
 * A US STATE as its two-letter postal abbreviation.
 *
 * Not a 50-member enum: territories, DC, and the military codes are all real service addresses in
 * principle, and a closed list would reject a legitimate one with no way forward. Two letters,
 * upper-cased, is the shape every downstream consumer (the Census geocoder, an invoice, a label)
 * actually needs — and the uppercase transform means "in" and "IN" are the same state rather than
 * two rows that sort apart on the address list.
 */
const stateField = z
  .string({ message: 'State is required.' })
  .trim()
  .transform((value) => value.toUpperCase())
  .refine((value) => /^[A-Z]{2}$/.test(value), 'Use the two-letter state code — IN, OH, MI.')

/**
 * A US ZIP, five digits or ZIP+4.
 *
 * TURF-010 asks for "US format, required fields" and this is the whole of the format rule that can
 * be enforced without a paid validation service. It deliberately does NOT check that the ZIP
 * exists or that it agrees with the city: that is a geocode, it is a network call, and TURF-010
 * defers geocoding explicitly. A rural or new-construction address that no geocoder knows must
 * still be serviceable today (the column comment on `latitude` says so).
 *
 * Stored as typed, including the +4, because the hyphenated form is what appears on mail.
 */
const postalCodeField = z
  .string({ message: 'ZIP code is required.' })
  .trim()
  .refine((value) => /^\d{5}(-\d{4})?$/.test(value), 'Use a five-digit ZIP, or ZIP+4.')

/**
 * A positive whole number, or explicit nothing.
 *
 * A STRING INPUT rather than `z.number()`, and never `z.coerce.number()`: the input yields a
 * string and coercion turns '' into 0 — which would store a lawn of zero square feet and trip
 * `properties_turf_area_positive` as an unreadable constraint error instead of an inline message.
 * Zero is not a small lawn; it is the absence of a measurement.
 */
const optionalPositiveInt = (label: string, max: number, hint: string) =>
  z
    .string()
    .trim()
    .nullish()
    .transform((value, context) => {
      if (value === '' || value === null || value === undefined) return null
      if (!/^\d{1,9}$/.test(value)) {
        context.addIssue({ code: 'custom', message: hint })
        return z.NEVER
      }
      const parsed = Number(value)
      // Mirrors `properties_turf_area_positive` / `properties_estimated_minutes_positive`. Mirrored
      // rather than letting the constraint fire, because ADR-0003 puts an expected input mistake
      // inline against its field while a constraint violation reaches an error boundary.
      if (parsed < 1) {
        context.addIssue({ code: 'custom', message: `${label} must be more than zero.` })
        return z.NEVER
      }
      if (parsed > max) {
        context.addIssue({ code: 'custom', message: `${label} is implausibly large — check the units.` })
        return z.NEVER
      }
      return parsed
    })

/**
 * A CHECKBOX. Absent from FormData means unchecked — that is how HTML works, and it is the
 * reason this accepts null rather than requiring a boolean.
 *
 * Any present value counts as checked EXCEPT the explicit 'false' a hidden companion input would
 * send, so the control works whether it is a bare checkbox (`value="on"`) or a checkbox paired
 * with a hidden field.
 */
const checkboxField = z
  .string()
  .nullish()
  .transform((value) => value !== null && value !== undefined && value !== '' && value !== 'false')

// ---------------------------------------------------------------------------
// The property
// ---------------------------------------------------------------------------

/** Mirrors the `property_type` enum in src/db/schema/properties.ts. Restated rather than importing
 *  the Drizzle enum, because `@/db/*` is off-limits from here by the layering rule and a Zod enum
 *  needs a runtime array. The duplication is checked, not trusted — properties.test.ts asserts
 *  this array against `properties.type.enumValues`. */
export const PROPERTY_TYPES = ['residential', 'commercial', 'industrial', 'municipal'] as const

export type PropertyTypeValue = (typeof PROPERTY_TYPES)[number]

export const PROPERTY_TYPE_LABEL: Readonly<Record<PropertyTypeValue, string>> = {
  residential: 'Residential',
  commercial: 'Commercial',
  industrial: 'Industrial',
  municipal: 'Municipal',
}

/** Mirrors the `no_salt_alternative` enum in src/db/schema/properties.ts. Restated for the same
 *  reason as PROPERTY_TYPES — `@/db/*` is off-limits here by the layering rule — and checked
 *  against `properties.noSaltAlternative.enumValues` in properties.test.ts rather than trusted. */
export const NO_SALT_ALTERNATIVES = [
  'none',
  'sand_or_grit_ok',
  'pet_safe_deicer_ok',
  'customer_supplies_own',
] as const

export type NoSaltAlternativeValue = (typeof NO_SALT_ALTERNATIVES)[number]

/** Office-facing wording. Phrased as what the crew MAY do, never as what they may not: the panel
 *  reading "sand or grit is OK" is the whole point of TURF-028 (a), where a bare prohibition is
 *  what pushed a driver into choosing between the flag and a hazard. */
export const NO_SALT_ALTERNATIVE_LABEL: Readonly<Record<NoSaltAlternativeValue, string>> = {
  none: 'Nothing — traction material only',
  sand_or_grit_ok: 'Sand or grit is OK',
  pet_safe_deicer_ok: 'Pet-safe / plant-safe de-icer is OK',
  customer_supplies_own: 'Customer supplies their own product',
}

const propertyFields = {
  // Required, and NOT defaulted. A property with no account cannot be billed, and the FK is
  // `not null` with `on delete restrict` for that reason. TURF-010 has this auto-selected from the
  // customer context; auto-selected is not the same as optional.
  customerId: uuidField('The customer'),

  // Operator shorthand — "Main St entrance", "pool area". An HOA can have six properties on one
  // street and the street address alone does not identify them (the column comment says so).
  label: optionalText(200),

  addressLine1: requiredText('A street address', 200),
  addressLine2: optionalText(200),
  city: requiredText('City', 120),
  state: stateField,
  postalCode: postalCodeField,

  // Defaults to `residential` to match the column default: most of this book is houses.
  //
  // `.nullish()`, NOT `.optional()`, and a test caught the difference. `formData.get('type')`
  // returns **null** for an absent key rather than undefined, so `.optional()` rejected the whole
  // create with "Choose what kind of place this is." against a field the operator never saw. The
  // select on the form always submits a value, which is why this only reaches the parse through the
  // path that matters most: a caller — or a no-JS POST from a trimmed form — that omits the key
  // entirely. Every other optional field in this file already goes through a `.nullish()` pipeline
  // for the same reason; this one was the outlier.
  type: z
    .enum(PROPERTY_TYPES, { message: 'Choose what kind of place this is.' })
    .nullish()
    .transform((value) => value ?? 'residential'),

  // TURF-010's `turf_area`. Whole square feet — nobody measures a lawn to a fraction of a foot.
  // 5,000,000 sq ft is ~115 acres, well past anything this operation mows and low enough to catch
  // a mis-keyed extra digit.
  turfAreaSqft: optionalPositiveInt(
    'Turf area',
    5_000_000,
    'Turf area is whole square feet — 8400, not 8,400 sq ft.',
  ),

  // TURF-010's `mow_time_estimate`. An ESTIMATE for quoting and route planning; the actual
  // duration is derived per visit from arrival/departure and is shown beside this on the record
  // (CORRECTION 2). 1440 is one day — anything longer is a typo, not a property.
  estimatedServiceMinutes: optionalPositiveInt(
    'The service time estimate',
    1_440,
    'Enter the estimate in whole minutes — 45, not "45 min".',
  ),

  gateDetails: multilineNotes(2_000),
  obstacles: multilineNotes(2_000),
  slopeNotes: multilineNotes(2_000),
  parkingNotes: multilineNotes(2_000),
  crewNotes: multilineNotes(4_000),

  // The three high-stakes flags. They exist so a gate code or a dog warning is not buried in free
  // text (domain-rules §6) — the standing-notes panel floats them above the prose. Editable here
  // because a form that could set the note and not the flag would leave the panel's ordering
  // describing a property that has changed.
  requiresAccessCode: checkboxField,
  hasAnimalWarning: checkboxField,
  isNoSalt: checkboxField,

  // WHAT IS PERMITTED INSTEAD (TURF-028 (a)). `.nullish()` for the same reason `type` is — an
  // absent key reads as null out of FormData, not undefined — and defaulting to `'none'` matches
  // the column default, so a caller that never sends the field gets the strict reading.
  noSaltAlternative: z
    .enum(NO_SALT_ALTERNATIVES, { message: 'Choose what the crew may use instead.' })
    .nullish()
    .transform((value) => value ?? 'none'),

  // WHERE SNOW MAY NOT BE PILED (TURF-037). Free text, because the "where" is the whole content and
  // is not closeable to a picker. Blank becomes null, and null is "no restriction" — the column has
  // no separate boolean to disagree with it, and `properties_snow_pile_restrictions_not_blank`
  // refuses the blank-but-flagged state outright. 1,000 characters: a few sentences about one lot,
  // not a second copy of the crew notes.
  snowPileRestrictions: multilineNotes(1_000),
}

/**
 * An alternative only means something as a NARROWING of a prohibition, so it is rejected without
 * the flag — mirroring `properties_no_salt_alternative_needs_flag`.
 *
 * CHECKED HERE AS WELL AS IN POSTGRES, DELIBERATELY. The constraint is the guarantee; this is the
 * error message. Without it the office unticking "No salt" while a permission stands raises a
 * driver-level integrity error, which ADR-0003 classifies as unexpected and the form renders as
 * "something went wrong" — for a mistake that has an obvious correction the operator can make.
 */
function refineNoSalt(
  data: { isNoSalt: boolean; noSaltAlternative: NoSaltAlternativeValue },
  ctx: z.RefinementCtx,
): void {
  if (!data.isNoSalt && data.noSaltAlternative !== 'none') {
    ctx.addIssue({
      code: 'custom',
      path: ['noSaltAlternative'],
      message: 'Tick “No salt” first — an alternative only applies where salt is refused.',
    })
  }
}

export const createPropertySchema = z.object(propertyFields).superRefine(refineNoSalt)

/** Edit carries the id. Re-parsed as a uuid rather than trusted from the hidden input, because a
 *  Server Action is a public URL and the hidden field is exactly as trustworthy as a query
 *  parameter. */
export const updatePropertySchema = z
  .object({
    id: uuidField('The property'),
    ...propertyFields,
  })
  .superRefine(refineNoSalt)

/**
 * THE INLINE CREW-NOTE EDIT — the narrowest possible schema, and deliberately its own.
 *
 * Two fields, because this is the field that gets changed most often and in the smallest
 * increments: the owner learns one thing about one property at 4pm ("the dog escapes") and wants
 * to record that one thing. Routing that through `updatePropertySchema` would mean the inline
 * editor had to round-trip every other column — address, ZIP, turf area, three flags — and any
 * field it failed to echo back would be silently blanked on save. A two-field schema cannot have
 * that bug.
 */
export const updateCrewNotesSchema = z.object({
  id: uuidField('The property'),
  crewNotes: multilineNotes(4_000),
})

export type CreatePropertyInput = z.output<typeof createPropertySchema>
export type UpdatePropertyInput = z.output<typeof updatePropertySchema>
export type UpdateCrewNotesInput = z.output<typeof updateCrewNotesSchema>

/**
 * A Zod error into our `AppError.fields` shape, so each message renders inline against its input
 * (ADR-0003 §1).
 *
 * THE THIRD COPY OF THIS FUNCTION, which is the moment equipment.schema.ts nominated for lifting
 * it into src/lib ("If a third action file needs it, that is the moment"). Not lifted here anyway,
 * and that is a deliberate deferral rather than an oversight: the shared home would be
 * `src/lib/zod-fields.ts`, three action modules would change import in one commit, and two of
 * those modules are owned by another agent this round. Reported to `foreman` as a one-commit
 * cleanup instead of taken unilaterally in the middle of a concurrent edit.
 */
// Lifted to src/lib/field-errors.ts once a third action file needed it; re-exported here so
// every action keeps importing its schema module and nothing else.
export { fieldErrorsFrom } from '@/lib/field-errors'
