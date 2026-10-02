// WHAT THE CREW SPREAD — the pure half, so it is testable without a browser or a database.
//
// WHY THIS FEATURE EXISTS AT ALL. `visits.materials_used` had exactly ONE writer, the `completeVisit`
// action, and the field UI never sent it: `buildPayload` carried arrival, departure, hours and the
// note, and nothing else. The 14 seeded materials lines were written by the seed. **A crew could not
// record that they salted.** Found while starting TURF-028 (d), whose check would have guarded an
// input that did not exist — it would have passed every test written for it and never fired in
// production.
//
// WHY IT MATTERS MOST FOR MONEY, which is not the obvious answer. Snow materials bill SEPARATELY from
// the push: the seeded rows show a $185 commercial push carrying $145 of salt, and a $55 residential
// one carrying $18. So an unrecorded materials line is not a costing gap, it is roughly a fifth to a
// quarter of the invoice, gone. Liability is second (a slip-and-fall defence is "we cleared it, we
// salted it, here is the timestamped record") and job costing third.
//
// ---------------------------------------------------------------------------
// PRESET PLUS FREE TEXT, and this reconciles two rulings that read as opposed
// ---------------------------------------------------------------------------
//
// `green-thumb` ruled FREE TEXT: "~350 lb bulk salt" is the crew's genuine knowledge, nobody runs a
// scale on a spreader, and a numeric field forces false precision or gets skipped. `field-scout` and
// `note-presets.tsx` both hold the opposite line — "presets are reportable, free text isn't", because
// a typed note cannot answer "how much salt did we spread this season".
//
// Both are right about different halves of the same string. **The PRODUCT is a closed vocabulary; the
// QUANTITY is not.** There are five things a truck spreads and the office needs to sum them; there is
// no fixed vocabulary for "about a hopper and a half". So the product is a preset and the quantity is
// free text, and the stored value is `"Bulk salt · ~350 lb"` — greppable at the front, honest at the
// back.
//
// That is a real improvement on either alone: pure free text makes "salt", "Salt", "rock salt",
// "treated" and "ice melt" five ungroupable answers for one thing, and a pure picker would have to
// invent quantity buckets the crew cannot honestly choose between at 4am.

/**
 * WHAT A TRUCK SPREADS ON A SNOW PUSH. Ordered by tap frequency rather than alphabetically — the two
 * salts are the common case and sit first, `customer_own` is rare and sits last.
 *
 * `traction_only` IS A MATERIAL RECORD, not the absence of one, and it is the entry that makes this
 * list honest on a no-salt property: "we sanded, we spread nothing that melts" is a positive fact the
 * office needs when the customer calls, and without it the crew's only options are to lie or to leave
 * the field empty.
 *
 * The ids are stable and stored nowhere — only the LABEL reaches the database, because
 * `materials_used` is a text column and inventing a code column is TURF-029's argument, not this
 * ticket's.
 */
// MINNESOTA COLD (TURF-076). Rock salt stops working well around 15–20°F, and a Twin Cities night
// routinely goes below that, so a crew there spreads treated (pre-wet) salt or a chloride blend that a
// list of plain salts could not record. Both MELT, so both trip `conflictsWithNoSalt`: a no-salt
// property objects to any chloride, not only to rock salt. Ordered by how often a crew reaches for it.
const SNOW_PRESETS = [
  { id: 'bulk_salt', label: 'Bulk salt', melts: true },
  { id: 'treated_salt', label: 'Treated salt (pre-wet)', melts: true },
  { id: 'bagged_salt', label: 'Bagged salt', melts: true },
  { id: 'sand_grit', label: 'Sand or grit', melts: false },
  { id: 'pet_safe', label: 'Pet-safe de-icer', melts: true },
  { id: 'chloride_blend', label: 'Calcium / magnesium chloride', melts: true },
  { id: 'customer_own', label: "Customer's own product", melts: true },
  { id: 'traction_only', label: 'Nothing spread', melts: false },
] as const

/**
 * WHAT GOES DOWN ON A TREATMENT APPLICATION — a separate list, because the vocabularies do not
 * overlap at all: "Bulk salt" means nothing on a fertilizer round and "Fertilizer" means nothing on a
 * snow push.
 *
 * TREATMENT WAS ALMOST MISSED, and it is worth recording why. This capture was scoped snow-only, on
 * the reasoning that materials matter only on snow. `green-thumb` corrected it: mid-August to
 * mid-September is the curative grub-control window in the Twin Cities, and a grub treatment is roughly $85–120 of
 * labour against $40–65 of materials — so an unrecorded line is about 35% of that invoice, the same
 * proportion as snow. The gate was too narrow on the DOMAIN, not merely inconvenient for the demo.
 *
 * The three reasons are the snow reasons, unchanged: it bills separately, it is proof of application
 * when a customer calls in September saying the grubs took the lawn, and some products carry licensing
 * and re-entry obligations where the record of what and when is not optional.
 *
 * `melts: false` throughout, and that is not a fudge: `conflictsWithNoSalt` asks "did this melt ice on
 * a property that refused that", which is a question about winter chemistry. A no-salt property has no
 * opinion about fertilizer, and a preset list that answered otherwise would fire the warning on a
 * treatment stop for no reason.
 */
const TREATMENT_PRESETS = [
  { id: 'fertilizer', label: 'Fertilizer', melts: false },
  { id: 'grub_control', label: 'Grub control', melts: false },
  // "(crabgrass)" so a September crew does not pick it for a fall round (TURF-076).
  { id: 'pre_emergent', label: 'Pre-emergent (crabgrass)', melts: false },
  { id: 'broadleaf', label: 'Broadleaf weed control', melts: false },
  { id: 'insecticide', label: 'Insecticide', melts: false },
  { id: 'fungicide', label: 'Fungicide', melts: false },
] as const

/**
 * Every preset, both divisions, for the id lookups.
 *
 * ONE FLAT SET FOR RESOLUTION, TWO LISTS FOR DISPLAY. A draft written on a snow stop must still
 * resolve if the office later changes that visit's service type — an unresolvable id would put a raw
 * `bulk_salt` in front of the office, which `composeMaterials` exists to prevent.
 */
export const MATERIAL_PRESETS = [...SNOW_PRESETS, ...TREATMENT_PRESETS] as const

export type MaterialPresetId = (typeof MATERIAL_PRESETS)[number]['id']

/**
 * The presets to OFFER for a service type, or an empty list for one that consumes no materials.
 *
 * MOWING GETS NOTHING, and the empty list is how the caller knows not to render the control at all —
 * a materials row on a mow is a field nobody fills and everybody scrolls past. Keyed on service type
 * rather than division because `treatment` and `snow` are service types, and division would lump
 * treatment in with lawncare mowing.
 */
export function materialPresetsFor(
  serviceType: string,
): readonly (typeof MATERIAL_PRESETS)[number][] {
  if (serviceType === 'snow') return SNOW_PRESETS
  if (serviceType === 'treatment') return TREATMENT_PRESETS
  return []
}

/** The separator between the product and the quantity. One character, so the office can split on it. */
const JOIN = ' · '

/** Longest stored value, matching `materialsUsed: optionalNote(500)` in visits.schema.ts. */
export const MAX_MATERIALS_LENGTH = 500

/**
 * Longest no-salt exception reason, matching `noSaltExceptionReason: optionalNote(300)`.
 *
 * TIGHTER THAN THE NOTE DEFAULT (2,000) because this is one sentence typed with gloves on, and it is
 * bounded in BOTH places on purpose — the input stops accepting characters the action would reject,
 * so a crew never types past a limit and then loses the tail on submit.
 */
export const MAX_REASON_LENGTH = 300

export function materialPresetById(id: string): (typeof MATERIAL_PRESETS)[number] | undefined {
  return MATERIAL_PRESETS.find((preset) => preset.id === id)
}

/**
 * The string that reaches `visits.materials_used`, or null.
 *
 * NULL RATHER THAN AN EMPTY STRING when the crew recorded nothing, because the column is nullable and
 * `''` is a claim ("we spread nothing") that an untouched field has no right to make. The distinction
 * is the one `visits.materials_used`'s own comment draws, and the office gap report depends on it: a
 * null is "nobody wrote it down", an empty string would be indistinguishable from that while looking
 * deliberate.
 *
 * QUANTITY WITHOUT A PRODUCT IS STILL RECORDED. A crew who types "2 bags" and taps Complete without
 * touching a preset has told us something true, and refusing it to keep the format tidy is how a field
 * stops being used. The reverse also holds: a tapped preset with no quantity is "Bulk salt", which is
 * the honest record when nobody knows the amount.
 */
export function composeMaterials(
  presetId: string | null,
  quantity: string | null,
): string | null {
  const preset = presetId === null ? undefined : materialPresetById(presetId)
  const trimmed = quantity?.trim() ?? ''

  // "Nothing spread" NEVER takes a quantity, because there is no amount of nothing. Composing
  // "Nothing spread · 2 bags" would store a self-contradiction, so the preset wins and the stray text
  // is dropped — the crew tapped the thing that means "no product", and that is the clearer signal.
  if (preset?.id === 'traction_only') return preset.label

  if (preset === undefined) return trimmed === '' ? null : truncate(trimmed)
  if (trimmed === '') return preset.label
  return truncate(`${preset.label}${JOIN}${trimmed}`)
}

/**
 * Bounded at the column's limit, and cut at the END rather than refused.
 *
 * A 500-character materials line is not a real crew entry — it is a stuck key or a paste — and the
 * choice is between rejecting the completion and storing the first 500 characters. Rejecting loses the
 * arrival and departure timestamps travelling in the same payload, which on a snow visit is the
 * liability record. So it truncates, and the schema's own `optionalNote(500)` is the backstop if this
 * is ever bypassed.
 */
function truncate(value: string): string {
  return value.length <= MAX_MATERIALS_LENGTH ? value : value.slice(0, MAX_MATERIALS_LENGTH)
}

/**
 * DID THE CREW SPREAD SOMETHING THIS PROPERTY FORBIDS?
 *
 * The comparison `properties.no_salt_alternative` was created for — its own schema comment says the
 * enum exists "because TURF-028 (d) has to compare what was APPLIED against what was PERMITTED, and a
 * match needs a fixed vocabulary."
 *
 * ANSWERED FROM THE PRESET, NEVER FROM THE FREE TEXT. Keyword-matching the quantity field would be
 * guessing: "no salt used, sanded only" contains the word "salt" and means the opposite, and a check
 * that fires on it teaches the crew the warning is noise. The preset is a closed set, so the answer is
 * a lookup rather than an inference.
 *
 * RETURNS THE PERMITTED ALTERNATIVE so the caller can say what the property DOES accept. "You can't
 * salt here" is a scolding; "this property takes sand or grit — there's a bucket in the garage" is
 * the sentence that changes what happens next.
 *
 * THIS FUNCTION DOES NOT DECIDE WHAT HAPPENS. TURF-028 (d) owns the enforcement — a reason recorded as
 * a business fact, never a consent (ADR-0016) — and it is deliberately still unbuilt. What ships here
 * is the capture and this predicate, so (d) has a real input to guard instead of a hypothetical one.
 */
export function conflictsWithNoSalt(
  presetId: string | null,
  property: { isNoSalt: boolean; noSaltAlternative: string | null },
): { conflicts: boolean; permitted: string | null } {
  if (!property.isNoSalt) return { conflicts: false, permitted: null }

  const preset = presetId === null ? undefined : materialPresetById(presetId)
  // Nothing chosen is not a conflict. An empty materials line on a no-salt property is a gap for the
  // office to chase, not a violation to flag at the crew — and flagging it would fire on most stops.
  if (preset === undefined) return { conflicts: false, permitted: property.noSaltAlternative }
  if (!preset.melts) return { conflicts: false, permitted: property.noSaltAlternative }

  // A melting product was chosen. Whether that conflicts depends on what this property permits.
  const permitted = property.noSaltAlternative
  const allowed =
    (permitted === 'pet_safe_deicer_ok' && preset.id === 'pet_safe') ||
    // The customer's own product is theirs to permit; using what they left in the garage is the
    // instruction being followed, not broken.
    (permitted === 'customer_supplies_own' && preset.id === 'customer_own')

  return { conflicts: !allowed, permitted }
}

/**
 * THE DRAFT'S MATERIALS FIELDS AFTER A PRESET IS TAPPED.
 *
 * PURE, AND EXTRACTED FROM THE STORE ON PURPOSE. The rule it encodes — re-tapping clears the choice,
 * and changing the product clears the REASON — is the one place this feature can go quietly wrong, so
 * it is testable without a browser, a provider tree or localStorage.
 *
 * THE DEFECT IT PREVENTS, caught in review rather than in production: a crew taps "Bulk salt" on a
 * no-salt property, types "sheet ice on the walk", then corrects the product to "Sand or grit". The
 * conflict is gone and the textarea unmounts — but a reason left in the draft would still travel on the
 * payload, producing a compliant record carrying an explanation for something that did not happen.
 *
 * WHY NOT A COMPONENT EFFECT. The textarea is unmounted by the time the correction lands, so an
 * effect-based clear depends on a render that has already been thrown away. Only the state transition
 * sees every case, and this is that transition.
 */
export function materialsAfterPresetTap(
  current: { materialsPresetId: string | null; noSaltReason: string | null },
  tappedId: string,
): { materialsPresetId: string | null; noSaltReason: string | null } {
  return {
    // Re-tapping the chosen product clears it. A mis-tap needs an undo, and a separate clear control
    // would be a seventh gloved target on a grid of six.
    materialsPresetId: current.materialsPresetId === tappedId ? null : tappedId,
    // ALWAYS CLEARED, including on the re-tap that clears the product. The reason answers "why THIS
    // product here", so it cannot outlive the product it explains.
    noSaltReason: null,
  }
}
