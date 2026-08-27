import { describe, expect, it } from 'vitest'

import { classifyOdometerDay } from './odometer-gap-view-model'

// THE GAP REPORT'S RULE (TURF-060), asserted without a database.
//
// `odometer-gaps.ts` assembles the inputs with SQL; this function is the DECISION, and it is the part
// that has to be right. A wrong classification is either a tax record silently absent from the one
// report designed to surface exactly that, or a permanently unclearable row that teaches the office to
// ignore the screen.
//
// The two branches hardest to set up against real Postgres are free here: day one for a machine (no
// previous reading at all) and a partial row (start recorded, end still open).

describe('classifyOdometerDay — what counts as missing', () => {
  it('flags a machine with no readings at all', () => {
    // The urgent case. Somebody has to be asked what the dash said today, while anyone remembers.
    expect(
      classifyOdometerDay({ startMiles: null, endMiles: null, previousEndMiles: 112_340 }),
    ).toBe('missing')
  })

  it('flags a machine with no readings AND no history — a truck nobody has ever logged', () => {
    // Truck 2 in the seed, and the skid steer: no assignment, no readings, no previous row. It must
    // still be reported. A report of omissions that omits the never-logged machine is the worst
    // possible version of this feature.
    expect(classifyOdometerDay({ startMiles: null, endMiles: null, previousEndMiles: null })).toBe(
      'missing',
    )
  })

  it('prefers MISSING over discontinuity when there is no reading at all', () => {
    // Ordering matters. An absent row with a lower-looking history is still fundamentally "nobody
    // wrote anything down", and that is the actionable message. Reporting it as a discontinuity would
    // send the office hunting for a number to correct that does not exist.
    expect(classifyOdometerDay({ startMiles: null, endMiles: null, previousEndMiles: 1 })).toBe(
      'missing',
    )
  })
})

describe('classifyOdometerDay — what counts as recorded', () => {
  it('accepts both readings continuing cleanly from the last one', () => {
    expect(
      classifyOdometerDay({ startMiles: 112_340, endMiles: 112_398, previousEndMiles: 112_340 }),
    ).toBeNull()
  })

  it('accepts an END-ONLY reading — the crew that logged out without a morning number', () => {
    // A partial log is a real record and must not be reported as missing: the day's mileage is still
    // derivable, and nagging about it would turn the report into a list of the office's preferences
    // rather than of actual problems.
    expect(
      classifyOdometerDay({ startMiles: null, endMiles: 112_398, previousEndMiles: 112_340 }),
    ).toBeNull()
  })

  it('accepts a START-ONLY reading', () => {
    expect(
      classifyOdometerDay({ startMiles: 112_340, endMiles: null, previousEndMiles: 112_340 }),
    ).toBeNull()
  })

  it('accepts a truck that did not move — equal readings are a real record', () => {
    expect(
      classifyOdometerDay({ startMiles: 112_340, endMiles: 112_340, previousEndMiles: 112_340 }),
    ).toBeNull()
  })

  it('accepts the FIRST EVER reading for a machine, with nothing to compare against', () => {
    // Day one. `previousEndMiles` is null and that must not read as a discontinuity — a comparison
    // against nothing has no answer, and reporting one would put every new truck on the report.
    expect(
      classifyOdometerDay({ startMiles: 112_012, endMiles: 112_070, previousEndMiles: null }),
    ).toBeNull()
  })

  it('accepts a reading of ZERO, which is a real dash on a new truck', () => {
    // `0` is falsy. A `!startMiles` check anywhere in this rule would classify a brand-new truck
    // delivered on a rollback as unlogged, which is why every check is an explicit `!== null`.
    expect(classifyOdometerDay({ startMiles: 0, endMiles: 14, previousEndMiles: null })).toBeNull()
  })
})

describe('classifyOdometerDay — the soft discontinuity flag', () => {
  it('flags a start BELOW the previous end, because an odometer does not run backwards', () => {
    // A transposed digit in a tax record: 112,043 typed for 112,430. Not urgent — the number is
    // written down and correctable — but it does not decay either. It stays wrong until someone edits.
    expect(
      classifyOdometerDay({ startMiles: 112_043, endMiles: 112_100, previousEndMiles: 112_340 }),
    ).toBe('discontinuity')
  })

  it('says NOTHING about a start ABOVE the previous end — unlogged miles are ordinary', () => {
    // THE ASYMMETRY IS THE DESIGN, and this is the seeded case: 112,131 -> 112,171, so 40 miles nobody
    // logged. Someone moved the truck on a day nobody recorded, which is the commonest thing that
    // happens to a paper log and is not something the office can act on. Flagging it would put a
    // permanently unclearable row on the report, and one of those makes the whole screen noise.
    expect(
      classifyOdometerDay({ startMiles: 112_171, endMiles: 112_205, previousEndMiles: 112_131 }),
    ).toBeNull()
  })

  it('does not flag a discontinuity when the day has no start to compare', () => {
    // An end-only row cannot disagree with the previous end — there is no start. Reporting one would
    // be inventing a comparison the data does not support.
    expect(
      classifyOdometerDay({ startMiles: null, endMiles: 112_398, previousEndMiles: 112_400 }),
    ).toBeNull()
  })

  it('flags a backwards start even on a partial row', () => {
    expect(
      classifyOdometerDay({ startMiles: 112_043, endMiles: null, previousEndMiles: 112_340 }),
    ).toBe('discontinuity')
  })

  it('flags a start one mile below, not just an obvious transposition', () => {
    // The rule is `<`, not "meaningfully below". A one-mile discrepancy is as impossible as a
    // thousand-mile one, and picking a tolerance would mean choosing a size of error to ignore in a
    // record a deduction is claimed from.
    expect(
      classifyOdometerDay({ startMiles: 112_339, endMiles: 112_400, previousEndMiles: 112_340 }),
    ).toBe('discontinuity')
  })
})
