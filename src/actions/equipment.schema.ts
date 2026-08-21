import { z } from 'zod'

import { dollarsToMicros } from '@/lib/money'
import {
  CARRIER_CATEGORIES,
  DECK_CATEGORIES,
  EQUIPMENT_CATEGORIES,
  EQUIPMENT_STATUSES,
} from '@/components/office/equipment-list-view-model'

// Zod schemas for the fleet record, colocated with the actions that parse them (TURF-032).
//
// PARSE, DON'T TRUST. A Server Action is a public endpoint (ADR-0002): every argument arrives
// from a hostile caller, including the ones the UI "would only ever" send. A narrowed dropdown is
// not validation — the category picker offers 21 grouped options and the parse below is what
// actually stops a 22nd.
//
// The schemas are exported separately from the actions so a test can exercise every validation
// failure without a session, a database, or a request.

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

const uuidField = (label: string) => z.string().uuid(`${label} is not a valid id.`)

/** A trimmed, non-empty string. Trimmed BEFORE the length check, because "   " is a blank machine
 *  name that `equipment_name_not_blank` would reject with an unreadable constraint error. */
const requiredText = (label: string, max = 200) =>
  z.string().trim().min(1, `${label} is required.`).max(max, `${label} is too long.`)

/** Optional free text. '' from an untouched input means "not recorded", which is a different
 *  fact from a value of zero length — the column is nullable and stays null. */
const optionalText = (max = 200) =>
  z
    .string()
    .trim()
    .max(max, 'That value is too long.')
    .transform((value) => (value === '' ? null : value))
    .nullish()
    .transform((value) => value ?? null)

/**
 * A uuid, or explicit nothing.
 *
 * '' IS A FIRST-CLASS ANSWER HERE and this is the field that makes the carrier relationship
 * clearable. An empty `<select>` option means "this machine is on a stand in the shop", which is
 * the true state of both seeded plows in August (green-thumb, 2026-08-21). If this coerced '' to
 * a validation failure the form could set a parent and never clear one, which is precisely the
 * orphan-plow failure the ticket names — except inverted, and worse, because the record would be
 * stuck claiming a blade is mounted on a truck in July.
 */
// One pipeline rather than a union, for the same reason as `optionalMoneyMicros` below: a failing
// union branch reports a bare "Invalid input" because Zod cannot know which member was meant, and
// "The carrier is not a valid id." is the message that tells the operator something.
const optionalUuid = (label: string) =>
  z
    .string()
    .trim()
    .nullish()
    .transform((value, context) => {
      if (value === '' || value === null || value === undefined) return null
      if (!UUID.test(value)) {
        context.addIssue({ code: 'custom', message: `${label} is not a valid id.` })
        return z.NEVER
      }
      return value
    })

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * MODEL YEAR, not purchase year — a 2019 mower bought used in 2023 is a 2019 machine.
 *
 * Bounds mirror `equipment_year_plausible` (1900-2100) so the operator gets a readable message
 * instead of a constraint violation. A string input rather than `z.number()`: the input yields a
 * string, and `z.coerce.number()` would turn '' into 0, storing a machine built in the year zero.
 */
const optionalYear = z
  .string()
  .trim()
  .nullish()
  .transform((value, context) => {
    if (value === '' || value === null || value === undefined) return null
    if (!/^\d{4}$/.test(value)) {
      context.addIssue({ code: 'custom', message: 'Enter a four-digit model year.' })
      return z.NEVER
    }
    const year = Number(value)
    // 1900 rather than a tighter floor: antique tractors are real in this trade. The upper bound is
    // generous because model years run ahead of the calendar.
    if (year < 1900 || year > 2100) {
      context.addIssue({ code: 'custom', message: 'That model year is not plausible.' })
      return z.NEVER
    }
    return year
  })

/**
 * DECK WIDTH IN WHOLE INCHES. Nobody quotes a fractional deck and every spec sheet in the trade
 * is an integer, so integer inches is exact rather than a rounding of something finer.
 *
 * Bounds mirror `equipment_deck_width_mowers_only` (12-200). The mowers-only half of that check
 * is enforced by the cross-field refine below, not here, because it needs the category.
 */
const optionalDeckWidth = z
  .string()
  .trim()
  .nullish()
  .transform((value, context) => {
    if (value === '' || value === null || value === undefined) return null
    if (!/^\d{1,3}$/.test(value)) {
      context.addIssue({
        code: 'custom',
        message: 'Deck width is whole inches — 21, 36, 48, 52, 61, 72.',
      })
      return z.NEVER
    }
    const inches = Number(value)
    if (inches < 12 || inches > 200) {
      context.addIssue({ code: 'custom', message: 'A deck is between 12 and 200 inches.' })
      return z.NEVER
    }
    return inches
  })

/**
 * MONEY. Arrives as a decimal STRING and is converted by src/lib/money.ts — never `z.number()`,
 * never `Number()`. A float here is a wrong fleet value: 0.1 as a float is not 0.1.
 *
 * Output is `bigint` microdollars, which is what the column expects (ADR-0005).
 *
 * OPTIONAL, and that is a domain requirement rather than leniency: the owner will genuinely not
 * remember what a six-year-old trimmer cost, and an equipment list that refuses the trimmer is an
 * equipment list nobody keeps up to date (the schema says so at the column). Null is "not
 * recorded" and is NOT zero — a zero would be summed into a fleet-value total as a real
 * measurement.
 */
// ONE transform over a nullish string, NOT a `z.union([z.literal(''), …, money])`.
//
// The union form was the first version and it was wrong in a way only a test caught: when the money
// branch fails, Zod cannot know which union member the caller MEANT, so it discards every branch's
// message and reports a bare "Invalid input". The operator typing "-100" was told nothing, and the
// specific, actionable sentence below — "cannot be negative. A credit belongs on a purchase
// document." — never reached the screen. A single pipeline owns the whole decision and keeps its
// own messages.
const optionalMoneyMicros = (label: string) =>
  z
    .string()
    .trim()
    .nullish()
    .transform((value, context) => {
      // '' from an untouched field means "not recorded", which is a different fact from zero: a
      // trimmer whose price the owner does not remember is not a free trimmer.
      if (value === '' || value === null || value === undefined) return null

      const micros = dollarsToMicros(value)
      if (micros === null) {
        context.addIssue({ code: 'custom', message: `${label} is not a valid amount.` })
        return z.NEVER
      }
      // Mirrors `equipment_purchase_price_non_negative`. Money is unsigned on an asset record; a
      // credit belongs on a purchase document.
      if (micros < 0n) {
        context.addIssue({
          code: 'custom',
          message: `${label} cannot be negative. A credit belongs on a purchase document.`,
        })
        return z.NEVER
      }
      return micros
    })

/**
 * A Postgres `date` column, as 'YYYY-MM-DD'. NOT `z.coerce.date()`: coercing to a JS Date
 * introduces a timezone the string never had, and a machine bought on the 1st would land on the
 * previous month for anyone west of UTC (docs/standards.md § Money and time).
 *
 * `purchase_date` answers "March 2024", never 14:05Z — which is why the column is a `date`.
 */
const optionalCalendarDate = z
  .string()
  .trim()
  .nullish()
  .transform((value, context) => {
    if (value === '' || value === null || value === undefined) return null
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      context.addIssue({ code: 'custom', message: 'Use a date in YYYY-MM-DD form.' })
      return z.NEVER
    }
    // Rejects 2026-02-30 and 2026-13-01, which the regex happily accepts — `Date` does not reject
    // an unreal date, it ROLLS OVER, so a typo would file the purchase in the wrong month.
    // Compared back as a string so the check is purely structural and no local timezone is
    // consulted.
    const parsed = new Date(`${value}T00:00:00Z`)
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
      context.addIssue({ code: 'custom', message: 'That date does not exist.' })
      return z.NEVER
    }
    return value
  })

// ---------------------------------------------------------------------------
// The machine
// ---------------------------------------------------------------------------

// The enums restate the view model's arrays rather than importing the Drizzle enum, because
// `@/db/*` is off-limits from here by the layering rule and a Zod enum needs a runtime array.
// That duplication is checked, not trusted: the view model's array is asserted against
// `equipment.category.enumValues` in equipment-list.test.ts, so the chain schema → view model →
// this parse cannot drift silently.
const categoryField = z.enum(EQUIPMENT_CATEGORIES, { message: 'Choose what kind of machine this is.' })

const statusField = z.enum(EQUIPMENT_STATUSES, { message: 'Choose a status.' })

const machineFields = {
  name: requiredText('A name', 200),
  category: categoryField,
  // Defaults to `active` to match the column default: a machine being added to the list is being
  // added because it is in service.
  status: statusField.optional().transform((value) => value ?? 'active'),
  parentEquipmentId: optionalUuid('The carrier'),
  divisionId: optionalUuid('The division'),
  make: optionalText(120),
  model: optionalText(120),
  year: optionalYear,
  serialNumber: optionalText(120),
  deckWidthInches: optionalDeckWidth,
  purchasePrice: optionalMoneyMicros('The purchase price'),
  purchaseDate: optionalCalendarDate,
  notes: optionalText(2_000),
}

/**
 * CROSS-FIELD RULES, applied to both create and edit so neither path can be the lenient one.
 *
 * Each one mirrors a database check, and the reason for mirroring rather than letting the
 * constraint fire is ADR-0003: a constraint violation is an unexpected failure that reaches an
 * error boundary, while these are expected input mistakes that belong inline against the field
 * the operator typed in.
 */
function withCrossFieldRules<T extends z.ZodTypeAny>(schema: T) {
  return schema.superRefine((value, context) => {
    const machine = value as {
      category: (typeof EQUIPMENT_CATEGORIES)[number]
      deckWidthInches: number | null
    }

    // Mirrors `equipment_deck_width_mowers_only`. A 52-inch pickup truck is a data-entry error
    // that would land in the middle of the right-sizing report, where it is very hard to spot —
    // the report groups by (category, deck_width_inches), so a truck with a deck becomes a row
    // in a mower comparison.
    if (
      machine.deckWidthInches !== null &&
      !DECK_CATEGORIES.includes(machine.category)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['deckWidthInches'],
        message: 'Only a mower has a deck. Clear the width, or change the category.',
      })
    }
  })
}

export const createEquipmentSchema = withCrossFieldRules(z.object(machineFields))

/**
 * Edit carries the id, and the id is what makes the self-parent check expressible at the
 * boundary.
 *
 * `equipment_no_self_parent` exists in the database and the picker does not offer the row being
 * edited — but a Server Action is a public URL, so the only place that actually holds is here. A
 * caller POSTing `{ id: X, parentEquipmentId: X }` gets a readable field error rather than a
 * constraint violation surfacing as a 500.
 */
export const updateEquipmentSchema = withCrossFieldRules(
  z
    .object({ id: uuidField('The machine'), ...machineFields })
    .superRefine((value, context) => {
      if (value.parentEquipmentId !== null && value.parentEquipmentId === value.id) {
        context.addIssue({
          code: 'custom',
          path: ['parentEquipmentId'],
          message: 'A machine cannot be mounted on itself.',
        })
      }
    }),
)

/** Just the id — for the unload-a-carrier action, which needs no other field. Declared rather
 *  than `.pick()`ed off `updateEquipmentSchema`, because a schema carrying a `superRefine` is no
 *  longer an object schema in Zod 4 and has no `.pick`. */
export const equipmentIdSchema = z.object({ id: uuidField('The machine') })

export type CreateEquipmentInput = z.output<typeof createEquipmentSchema>
export type UpdateEquipmentInput = z.output<typeof updateEquipmentSchema>

/**
 * The carrier categories, re-exported for the action's own carrier check.
 *
 * The ACTION verifies that the chosen parent is a carrier (truck / trailer / skid steer) by
 * reading the parent row, which a schema cannot do — it has an id, not a category. Stated here so
 * the two halves of that rule are findable together.
 */
export { CARRIER_CATEGORIES }

/**
 * A Zod error into our `AppError.fields` shape, so each message renders inline against its input
 * (ADR-0003 §1). Same contract as `fieldErrorsFrom` in visits.schema.ts — duplicated rather than
 * shared because these two modules are the only callers and a shared helper would be a third file
 * for eight lines. If a third action file needs it, that is the moment to lift it into src/lib.
 */
export function fieldErrorsFrom(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {}
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.join('.') : '_form'
    if (!Object.hasOwn(fields, key)) fields[key] = issue.message
  }
  return fields
}
