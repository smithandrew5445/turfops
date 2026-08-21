// TURF-031. The `crews` table's colour column duplicates two things it cannot import, and this
// file is what keeps both copies honest. A schema module may not import a `.tsx` (ADR-0001
// layering) and a migration cannot call JavaScript, so the duplication is structural — the test is
// the mechanism that makes it safe rather than a latent drift.

import { describe, expect, it } from 'vitest'

import { CREW_TONES } from '@/components/office/property-list-view-model'
import { crewToneFor } from '@/db/queries/properties-list'
import { CREW_A, CREW_B, crewIdFor, crewRows } from '@/db/seed/accounts'

import { CREW_TONE_VALUES } from './crews'

describe('CREW_TONE_VALUES', () => {
  // If this fails, `crews_color_tone_known` is rejecting a tone the UI can render, or admitting
  // one it cannot. Either way the master address list has a crew it cannot draw.
  it('is exactly the design tokens the master address list renders', () => {
    expect([...CREW_TONE_VALUES]).toEqual([...CREW_TONES])
  })
})

describe('the seeded crews', () => {
  // The demo's colours are seeded to match what `crewToneFor`'s FNV-1a hash already produces, so
  // applying migration 0003 does not repaint the master address list. A follow-up moving the view
  // model onto the stored column is then a no-op on screen — which is exactly what makes it safe
  // to do as a separate change. If this fails, that follow-up would visibly recolour the demo.
  it('carry the colour the current hash already shows for them', () => {
    for (const crew of crewRows) {
      expect(crew.colorTone).toBe(crewToneFor(crew.name))
    }
  })

  it('are named in the normalized form the database will accept', () => {
    // `crews_name_normalized` rejects leading/trailing whitespace and interior runs, and
    // `crews_name_not_blank` rejects the empty string. A seed that violated either would fail at
    // insert rather than here, but failing here names the reason.
    for (const crew of crewRows) {
      expect(crew.name).toBe(crew.name.trim().replace(/\s+/g, ' '))
      expect(crew.name.length).toBeGreaterThan(0)
    }
  })

  it('have no two names differing only in case', () => {
    // The same rule `crews_name_unique_ci` enforces. Two seeded crews colliding here would split
    // the demo's history across two rows, which is the bug TURF-031 exists to stop.
    const normalized = crewRows.map((crew) => crew.name.toLowerCase())
    expect(new Set(normalized).size).toBe(normalized.length)
  })

  it('resolve their ids by label, and reject a label that is not a crew', () => {
    expect(crewIdFor(CREW_A)).toBe(crewRows[0]?.id)
    expect(crewIdFor(CREW_B)).toBe(crewRows[1]?.id)
    // A typo'd crew in the seed must stop the seed. Returning undefined would insert a row with a
    // null crew_id and surface as a constraint name instead of the label that caused it.
    expect(() => crewIdFor('Crew Z')).toThrow(/unknown crew/)
  })
})
