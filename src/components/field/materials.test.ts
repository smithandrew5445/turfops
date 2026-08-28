import { describe, expect, it } from 'vitest'

import {
  MATERIAL_PRESETS,
  MAX_MATERIALS_LENGTH,
  composeMaterials,
  conflictsWithNoSalt,
  materialPresetById,
  materialPresetsFor,
} from './materials'

describe('composeMaterials', () => {
  it('joins the product and the quantity with a separator the office can split on', () => {
    expect(composeMaterials('bulk_salt', '~350 lb')).toBe('Bulk salt · ~350 lb')
  })

  it('keeps the approximation exactly as typed', () => {
    // THE POINT OF FREE TEXT. "~350 lb", "half a hopper", "2 bags" are the crew's genuine knowledge,
    // and normalising any of them into a number would launder a guess into a measurement.
    for (const quantity of ['~350 lb', 'half a hopper', '2 bags', 'about 3 passes']) {
      expect(composeMaterials('bulk_salt', quantity)).toBe(`Bulk salt · ${quantity}`)
    }
  })

  it('returns null when the crew recorded nothing', () => {
    // NULL, NOT ''. The column is nullable and an empty string is a claim — "we spread nothing" —
    // that an untouched field has no right to make. An office gap report has to tell those apart.
    expect(composeMaterials(null, null)).toBeNull()
    expect(composeMaterials(null, '')).toBeNull()
    expect(composeMaterials(null, '   ')).toBeNull()
  })

  it('records a product with no quantity', () => {
    // The honest entry when nobody knows the amount. Refusing it would make "we salted, don't know
    // how much" unsayable, so the crew either invents a number or skips the field entirely.
    expect(composeMaterials('bagged_salt', null)).toBe('Bagged salt')
    expect(composeMaterials('bagged_salt', '  ')).toBe('Bagged salt')
  })

  it('records a quantity with no product', () => {
    // Also true information. Refusing it to keep the format tidy is how a field stops being used.
    expect(composeMaterials(null, '2 bags')).toBe('2 bags')
  })

  it('trims surrounding whitespace but not internal spacing', () => {
    expect(composeMaterials('bulk_salt', '  ~350 lb  ')).toBe('Bulk salt · ~350 lb')
  })

  it('never composes a quantity onto "Nothing spread"', () => {
    // A self-contradiction the store would otherwise accept. There is no amount of nothing, and the
    // preset is the clearer signal, so the stray text is dropped rather than stored beside it.
    expect(composeMaterials('traction_only', '2 bags')).toBe('Nothing spread')
    expect(composeMaterials('traction_only', null)).toBe('Nothing spread')
  })

  it('ignores an unknown preset id rather than storing it raw', () => {
    // A draft written by an older app version, or hand-edited on a shared tablet. It must degrade to
    // the quantity alone, never put a raw id like `bulk_salt` in front of the office.
    expect(composeMaterials('no_such_preset', '2 bags')).toBe('2 bags')
    expect(composeMaterials('no_such_preset', null)).toBeNull()
  })

  it('truncates at the column limit rather than refusing the completion', () => {
    // A 500-character materials line is a stuck key or a paste, never a crew entry. Refusing it would
    // lose the arrival and departure timestamps travelling in the same payload — which on a snow visit
    // IS the liability record. So it truncates.
    const composed = composeMaterials('bulk_salt', 'x'.repeat(600))
    expect(composed).toHaveLength(MAX_MATERIALS_LENGTH)
    expect(composed?.startsWith('Bulk salt · xxx')).toBe(true)
  })

  it('produces something storable for every preset', () => {
    // The sweep, so a preset added later cannot compose to null or to a raw id.
    for (const preset of MATERIAL_PRESETS) {
      const composed = composeMaterials(preset.id, '1 bag')
      expect(composed, preset.id).not.toBeNull()
      expect(composed, preset.id).toContain(preset.label)
      expect((composed ?? '').length).toBeLessThanOrEqual(MAX_MATERIALS_LENGTH)
    }
  })
})

describe('materialPresetById', () => {
  it('resolves every declared id and nothing else', () => {
    for (const preset of MATERIAL_PRESETS) {
      expect(materialPresetById(preset.id)?.label).toBe(preset.label)
    }
    expect(materialPresetById('bulk_salts')).toBeUndefined()
    expect(materialPresetById('')).toBeUndefined()
  })
})

describe('conflictsWithNoSalt', () => {
  const NO_SALT = { isNoSalt: true, noSaltAlternative: 'none' }
  const ORDINARY = { isNoSalt: false, noSaltAlternative: null }

  it('never conflicts on a property with no restriction', () => {
    // Most stops. The check must cost nothing on the compliant path or it becomes noise.
    for (const preset of MATERIAL_PRESETS) {
      expect(conflictsWithNoSalt(preset.id, ORDINARY).conflicts, preset.id).toBe(false)
    }
  })

  it('conflicts when a melting product is spread on a no-salt property', () => {
    expect(conflictsWithNoSalt('bulk_salt', NO_SALT).conflicts).toBe(true)
    expect(conflictsWithNoSalt('bagged_salt', NO_SALT).conflicts).toBe(true)
  })

  it('does not conflict on sand, grit, or nothing at all', () => {
    // The compliant answer on a no-salt property, and it must be frictionless — this is what the
    // crew is supposed to do.
    expect(conflictsWithNoSalt('sand_grit', NO_SALT).conflicts).toBe(false)
    expect(conflictsWithNoSalt('traction_only', NO_SALT).conflicts).toBe(false)
  })

  it('honours the permitted alternative rather than refusing every melting product', () => {
    // The enum exists for exactly this. A customer who accepts pet-safe de-icer has permitted a
    // product that melts, and flagging it would fire on the crew doing what they were told.
    expect(
      conflictsWithNoSalt('pet_safe', { isNoSalt: true, noSaltAlternative: 'pet_safe_deicer_ok' })
        .conflicts,
    ).toBe(false)
    expect(
      conflictsWithNoSalt('customer_own', {
        isNoSalt: true,
        noSaltAlternative: 'customer_supplies_own',
      }).conflicts,
    ).toBe(false)
  })

  it('still conflicts when the permitted alternative is a DIFFERENT melting product', () => {
    // The case a looser check would miss: bulk salt on a property that accepts pet-safe de-icer is
    // still the wrong product, and "it permits something that melts" is not the same as "it permits
    // this".
    expect(
      conflictsWithNoSalt('bulk_salt', { isNoSalt: true, noSaltAlternative: 'pet_safe_deicer_ok' })
        .conflicts,
    ).toBe(true)
    expect(
      conflictsWithNoSalt('pet_safe', {
        isNoSalt: true,
        noSaltAlternative: 'customer_supplies_own',
      }).conflicts,
    ).toBe(true)
  })

  it('does not conflict when no product was chosen', () => {
    // An empty materials line on a no-salt property is a gap for the office to chase, not a
    // violation to flag at the crew — and flagging it would fire on most stops.
    expect(conflictsWithNoSalt(null, NO_SALT).conflicts).toBe(false)
    expect(conflictsWithNoSalt('no_such_preset', NO_SALT).conflicts).toBe(false)
  })

  it('reports what the property DOES accept, so the caller can say it', () => {
    // "You can't salt here" is a scolding. "This property takes sand or grit" is the sentence that
    // changes what happens next, and it needs this value.
    expect(
      conflictsWithNoSalt('bulk_salt', { isNoSalt: true, noSaltAlternative: 'sand_or_grit_ok' }),
    ).toEqual({ conflicts: true, permitted: 'sand_or_grit_ok' })
  })

  it('is decided by the preset, never by keywords in the quantity', () => {
    // THE REASON THE SIGNATURE TAKES A PRESET ID AND NOT THE COMPOSED STRING. "no salt used, sanded
    // only" contains the word "salt" and means the opposite. A keyword check fires on it, the crew
    // learns the warning is noise, and it is then ignored on the one stop that mattered.
    expect(conflictsWithNoSalt('sand_grit', NO_SALT).conflicts).toBe(false)
  })
})

describe('the composed value survives the offline boundary', () => {
  it('is not one of the money keys the outbox refuses at enqueue', async () => {
    // WHY THIS IS ASSERTED RATHER THAN ASSUMED. The outbox rejects a payload carrying any money key
    // outright (`MONEY_PAYLOAD_KEYS`) — a crew tablet may not queue a price, because
    // `visit:write:job_costing` is a different permission and an offline write cannot be
    // re-authorized later. Materials are the one place that rule is easy to trip: the crew records
    // the QUANTITY and the office prices it, so `materials_used` is text while
    // `materials_cost_micros` and `materials_billed_micros` are money and stay office-only.
    //
    // If a later change ever sent a cost from this screen, the completion would be refused at enqueue
    // and the crew would lose the arrival and departure timestamps with it. This test is what makes
    // that a failing suite rather than a lost liability record.
    const { MONEY_PAYLOAD_KEYS } = await import('@/offline/outbox-entry')
    expect(MONEY_PAYLOAD_KEYS).not.toContain('materialsUsed')
    // And the inverse, so this cannot pass because the constant was emptied.
    expect(MONEY_PAYLOAD_KEYS).toContain('materialsCostMicros')
  })
})

describe('materialPresetsFor', () => {
  it('offers the salt vocabulary on snow and the chemical vocabulary on treatment', () => {
    // THE TWO LISTS MUST NOT OVERLAP, because a preset from the wrong season is worse than no preset:
    // "Bulk salt" on a fertilizer round is an option the crew has to read past, and if tapped it
    // writes a false record the office would have to interpret.
    const snow = materialPresetsFor('snow').map((preset) => preset.id)
    const treatment = materialPresetsFor('treatment').map((preset) => preset.id)

    expect(snow).toContain('bulk_salt')
    expect(treatment).toContain('grub_control')
    expect(snow.filter((id) => treatment.includes(id))).toEqual([])
  })

  it('offers nothing on a service type that consumes no materials', () => {
    // Mowing is most of the book. An empty list is how the caller knows not to render the control at
    // all, so this is the assertion that keeps a dead field off the busiest screen in the app.
    for (const serviceType of ['mowing', 'cleanup_spring', 'cleanup_fall', 'landscape']) {
      expect(materialPresetsFor(serviceType), serviceType).toEqual([])
    }
    expect(materialPresetsFor('not_a_service_type')).toEqual([])
  })

  it('resolves every offered preset through the flat lookup', () => {
    // The two-lists-for-display, one-set-for-resolution split. A preset offered on a stop but absent
    // from `MATERIAL_PRESETS` would compose to null and silently discard what the crew tapped.
    for (const serviceType of ['snow', 'treatment']) {
      for (const preset of materialPresetsFor(serviceType)) {
        expect(materialPresetById(preset.id), `${serviceType}/${preset.id}`).toBeDefined()
      }
    }
  })

  it('marks no treatment product as melting, so the no-salt warning cannot fire on a treatment', () => {
    // `conflictsWithNoSalt` asks a question about WINTER chemistry — did this melt ice on a property
    // that refused that. A no-salt property has no opinion about fertilizer, and a treatment preset
    // flagged `melts` would fire the warning on a stop where it means nothing, which is how a warning
    // becomes noise and then gets ignored on the one stop that mattered.
    const noSalt = { isNoSalt: true, noSaltAlternative: 'none' }
    for (const preset of materialPresetsFor('treatment')) {
      expect(conflictsWithNoSalt(preset.id, noSalt).conflicts, preset.id).toBe(false)
    }
  })
})
