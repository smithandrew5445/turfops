// HOW MUCH SNOW THIS PASS CLEARED, as a preset tap (TURF-014).
//
// `visits.accumulation_inches` existed and `completeVisit` accepted it, but nothing on the crew screen
// wrote it. A per-inch contract bills by it, so a driver who clears fourteen driveways at 3.1" and
// cannot record it leaves the office billing from memory.
//
// THE TIERS ARE THE ONES TWIN CITIES CONTRACTS ACTUALLY STEP ON (`green-thumb`, 2026-10-02): a 1"
// trigger is typical, and per-inch brackets break around 1-3, 3-6, 6-9, 9-12 and 12+. Presets, never a
// keyboard: `field-scout`'s rule for a gloved thumb at 4am. Whole inches only, because crews measure
// with a stick and half-inch precision would be invented (ADR-0014).
//
// INCHES ON THIS PASS, never the storm total — see the column's own note in src/db/schema/visits.ts.

export type AccumulationPreset = {
  /** The value stored, as the numeric(4,1) column's string form. */
  value: string
  label: string
}

export const ACCUMULATION_PRESETS: readonly AccumulationPreset[] = [
  // A SALT-ONLY RUN on ice or freezing rain is a real, billable event with no plowable depth. Without
  // a 0 preset a completed snow visit with nothing recorded is indistinguishable from "forgot".
  // A visit NOT serviced because it fell short of the trigger is a SKIP, not this.
  { value: '0', label: 'Under 1″ / ice' },
  { value: '1', label: '1″' },
  { value: '2', label: '2″' },
  { value: '3', label: '3″' },
  { value: '4', label: '4″' },
  { value: '6', label: '6″' },
  { value: '8', label: '8″' },
  { value: '10', label: '10″' },
  // "12 or more", stored as 12. A bare 12 would claim a precision nobody measured, so the control's
  // caption says the office corrects a deep storm, rather than adding a keyboard for it.
  { value: '12', label: '12″ or more' },
]

/**
 * The value after a tap. Re-tapping the chosen tier clears it, matching the materials presets: a
 * mis-tap needs an undo, and a separate clear control is one more gloved target.
 */
export function accumulationAfterTap(current: string | null, tapped: string): string | null {
  if (!ACCUMULATION_PRESETS.some((preset) => preset.value === tapped)) return current
  return current === tapped ? null : tapped
}

/**
 * The value read back from a persisted draft. Anything that is not a preset is dropped rather than
 * sent: localStorage is the crew's device and survives app versions.
 */
export function parseAccumulation(raw: unknown): string | null {
  return typeof raw === 'string' && ACCUMULATION_PRESETS.some((preset) => preset.value === raw)
    ? raw
    : null
}
