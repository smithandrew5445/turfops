import { describe, expect, it } from 'vitest'
import {
  MICROS_PER_CENT,
  MICROS_PER_DOLLAR,
  allocateCents,
  allocateMicros,
  centsToMicros,
  dbStringToMicros,
  dollarsToMicros,
  formatMicros,
  formatRate,
  microsToCents,
  microsToDbString,
  microsToDollarString,
  microsToRateString,
  multiplyMicros,
} from './money'

describe('dollarsToMicros', () => {
  it('converts plain dollar amounts to integer micros', () => {
    expect(dollarsToMicros('62.50')).toBe(62_500_000n)
    expect(dollarsToMicros('62')).toBe(62_000_000n)
    expect(dollarsToMicros('0.01')).toBe(10_000n)
  })

  it('tolerates the formatting a human actually types', () => {
    expect(dollarsToMicros(' $1,234.56 ')).toBe(1_234_560_000n)
  })

  it('preserves sub-cent unit rates — the reason this system uses micros', () => {
    // A per-sq-ft mowing rate. As cents this is 0.35 and rounds to 0 or 1 — on an
    // 8,400 sq ft lawn that is the difference between $0, $29.40, and $84.
    expect(dollarsToMicros('0.0035')).toBe(3_500n)
    expect(dollarsToMicros('0.000001')).toBe(1n)
  })

  it('rounds the 7th decimal away from zero so a credit is not understated', () => {
    expect(dollarsToMicros('0.0000005')).toBe(1n)
    expect(dollarsToMicros('-0.0000005')).toBe(-1n)
    expect(dollarsToMicros('0.0000004')).toBe(0n)
  })

  it('returns null rather than 0 on unparseable input', () => {
    for (const bad of ['', '-', 'twelve', '1.2.3', '$', 'NaN', '1e5']) {
      expect(dollarsToMicros(bad), bad).toBeNull()
    }
  })

  // The reason this module exists: 0.1 + 0.2 !== 0.3 must never reach an invoice.
  it('keeps float error out of summed amounts', () => {
    const total = dollarsToMicros('0.1')! + dollarsToMicros('0.2')!
    expect(total).toBe(300_000n)
    expect(microsToDollarString(total)).toBe('0.30')
  })

  it('parses the decimal string, not a binary float', () => {
    // 1.005 as an IEEE double is 1.00499999...; a float path rounds it down to 1.00.
    expect(dollarsToMicros('1.005')).toBe(1_005_000n)
    expect(microsToDollarString(dollarsToMicros('1.005')!)).toBe('1.01')
  })
})

describe('microsToDollarString', () => {
  it('always renders two decimal places', () => {
    expect(microsToDollarString(62_500_000n)).toBe('62.50')
    expect(microsToDollarString(62_000_000n)).toBe('62.00')
    expect(microsToDollarString(50_000n)).toBe('0.05')
    expect(microsToDollarString(0n)).toBe('0.00')
  })

  it('renders credits with a leading minus', () => {
    expect(microsToDollarString(-62_500_000n)).toBe('-62.50')
  })

  it('rounds half away from zero at the cent boundary', () => {
    expect(microsToDollarString(1_005_000n)).toBe('1.01')
    expect(microsToDollarString(-1_005_000n)).toBe('-1.01')
    expect(microsToDollarString(1_004_999n)).toBe('1.00')
  })
})

describe('microsToRateString', () => {
  it('keeps full precision for unit rates and trims trailing zeros', () => {
    expect(microsToRateString(3_500n)).toBe('0.0035')
    expect(microsToRateString(62_500_000n)).toBe('62.5')
    expect(microsToRateString(62_000_000n)).toBe('62')
    expect(microsToRateString(1n)).toBe('0.000001')
    expect(microsToRateString(-3_500n)).toBe('-0.0035')
  })
})

describe('microsToCents / centsToMicros', () => {
  it('round-trips whole cents exactly', () => {
    expect(microsToCents(centsToMicros(6250))).toBe(6250n)
    expect(centsToMicros(1)).toBe(MICROS_PER_CENT)
  })

  it('rounds sub-cent remainders half away from zero at the invoice boundary', () => {
    expect(microsToCents(5_000n)).toBe(1n)
    expect(microsToCents(4_999n)).toBe(0n)
    expect(microsToCents(-5_000n)).toBe(-1n)
  })
})

describe('multiplyMicros', () => {
  it('applies a fractional quantity to a rate', () => {
    // 8,400 sq ft at $0.0035/sq ft = $29.40 — impossible to express in cents.
    expect(multiplyMicros(3_500n, '8400')).toBe(29_400_000n)
    // 3.5 labor hours at $68/hr = $238.00
    expect(multiplyMicros(68_000_000n, '3.5')).toBe(238_000_000n)
    // 4.2 cu yd mulch at $62/yd = $260.40
    expect(multiplyMicros(62_000_000n, '4.2')).toBe(260_400_000n)
  })

  it('returns null on an unparseable quantity', () => {
    expect(multiplyMicros(68_000_000n, 'three')).toBeNull()
  })
})

describe('allocateMicros — micros in, MICROS out', () => {
  // These tests previously asserted CENTS from a function typed micros, encoding the bug as
  // correct. A $500 job split three ways returned 16_667n, which stored in a micro column and
  // rendered as $0.05. Unit discipline is the whole point of the assertions below.
  it('returns micros, not cents', () => {
    const shares = allocateMicros(62_500_000n, [1n, 1n])
    expect(shares).toEqual([31_250_000n, 31_250_000n])
    expect(shares.reduce((a, b) => a + b, 0n)).toBe(62_500_000n)
  })

  it('preserves the total exactly when it does not divide evenly', () => {
    const shares = allocateMicros(100_000_000n, [1n, 1n, 1n])
    // No micro is created or lost, even though 100/3 does not divide.
    expect(shares.reduce((a, b) => a + b, 0n)).toBe(100_000_000n)
    expect(shares).toEqual([33_333_334n, 33_333_333n, 33_333_333n])
  })

  it('the $500-across-three-lines case that would have under-billed 10,000x', () => {
    const shares = allocateMicros(500_000_000n, [1n, 1n, 1n])
    expect(shares.reduce((a, b) => a + b, 0n)).toBe(500_000_000n)
    // Every share is a plausible third of $500, not a fraction of a cent.
    for (const share of shares) expect(share).toBeGreaterThan(166_000_000n)
    expect(microsToDollarString(shares[0]!)).toBe('166.67')
  })

  it('weights proportionally', () => {
    expect(allocateMicros(100_000_000n, [3n, 1n])).toEqual([75_000_000n, 25_000_000n])
  })

  it('handles a zero total weight without dividing by zero', () => {
    expect(allocateMicros(100_000_000n, [0n, 0n])).toEqual([0n, 0n])
  })

  it('preserves sign on a credit', () => {
    const shares = allocateMicros(-100_000_000n, [1n, 1n, 1n])
    expect(shares.reduce((a, b) => a + b, 0n)).toBe(-100_000_000n)
  })
})

describe('allocateCents — for an invoice that must reconcile in pennies', () => {
  it('makes line items sum exactly to the rounded cent total', () => {
    const shares = allocateCents(100_000_000n, [1n, 1n, 1n])
    expect(shares.reduce((a, b) => a + b, 0n)).toBe(10_000n)
    expect(shares).toEqual([3334n, 3333n, 3333n])
  })

  it('weights proportionally', () => {
    expect(allocateCents(100_000_000n, [3n, 1n])).toEqual([7500n, 2500n])
  })

  it('preserves sign', () => {
    expect(allocateCents(-100_000_000n, [1n, 1n, 1n]).reduce((a, b) => a + b, 0n)).toBe(-10_000n)
  })
})

describe('db round-trip', () => {
  it('parses the string form the pg driver returns for a bigint column', () => {
    expect(dbStringToMicros('62500000')).toBe(62_500_000n)
    expect(dbStringToMicros('-40250000')).toBe(-40_250_000n)
    expect(dbStringToMicros(' 3500 ')).toBe(3_500n)
  })

  it('rejects anything non-integer rather than corrupting an amount', () => {
    for (const bad of ['62.50', '', 'abc', '6.25e7']) {
      expect(dbStringToMicros(bad), bad).toBeNull()
    }
  })

  it('survives storage and retrieval', () => {
    const original = 1_234_560_000n
    expect(dbStringToMicros(microsToDbString(original))).toBe(original)
  })

  it('survives an amount that would overflow int4 in micros', () => {
    // int4 caps at 2,147,483,647 micros = $2,147.48. A landscape install exceeds it,
    // which is why every money column is bigint.
    const bigJob = dollarsToMicros('12500.00')!
    expect(bigJob).toBe(12_500_000_000n)
    expect(dbStringToMicros(microsToDbString(bigJob))).toBe(bigJob)
  })
})

describe('formatMicros', () => {
  it('renders a currency string without a float round-trip', () => {
    expect(formatMicros(62_500_000n)).toBe('$62.50')
    expect(formatMicros(-40_250_000n)).toBe('-$40.25')
    expect(formatMicros(0n)).toBe('$0.00')
  })

  it('groups thousands', () => {
    expect(formatMicros(1_234_560_000n)).toBe('$1,234.56')
    expect(formatMicros(12_500_000_000n)).toBe('$12,500.00')
  })

  it('rounds an amount to two decimals rather than leaking sub-cent digits', () => {
    // An earlier fix overshot. Truncating a $0.0035/sq-ft rate to "$0.00" was wrong, so the
    // replacement kept full precision for anything sub-cent — which made an AMOUNT render as
    // "$29.5295" on the customer-shared property page. Both are wrong. An amount is two
    // decimals; `formatRate` is the sub-cent path, and this test asserts the boundary between
    // them rather than just "not the old bug".
    expect(formatMicros(29_529_500n)).toBe('$29.53')
    expect(formatMicros(1_005_000n)).toBe('$1.01')
    expect(formatMicros(3_500n)).toBe('$0.00')
    // ...and the rate formatter is what preserves it, so no precision is actually lost.
    expect(formatRate(3_500n, 'sq ft')).toBe('$0.0035/sq ft')
  })

  it('never renders more than two decimals, whatever the sub-cent remainder', () => {
    for (const micros of [1n, 3_500n, 29_529_500n, 62_500_001n, 999_999n]) {
      const out = formatMicros(micros)
      const decimals = out.split('.')[1] ?? ''
      expect(decimals.length, `${micros} -> ${out}`).toBe(2)
    }
  })
})

describe('formatRate', () => {
  it('keeps full precision and appends the unit', () => {
    expect(formatRate(3_500n, 'sq ft')).toBe('$0.0035/sq ft')
    expect(formatRate(68_000_000n, 'hr')).toBe('$68/hr')
    expect(formatRate(62_000_000n, 'cu yd')).toBe('$62/cu yd')
  })

  it('works without a unit', () => {
    expect(formatRate(3_500n)).toBe('$0.0035')
  })
})

describe('constants', () => {
  it('are the documented scale', () => {
    expect(MICROS_PER_DOLLAR).toBe(1_000_000n)
    expect(MICROS_PER_CENT).toBe(10_000n)
  })
})
