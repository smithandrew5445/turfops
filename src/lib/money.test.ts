import { describe, expect, it } from 'vitest'
import {
  centsToDollarString,
  centsToNumericString,
  dollarsToCents,
  isCents,
  numericStringToCents,
} from './money'

describe('dollarsToCents', () => {
  it('converts plain dollar amounts to integer cents', () => {
    expect(dollarsToCents('62.50')).toBe(6250)
    expect(dollarsToCents('62')).toBe(6200)
    expect(dollarsToCents('0.01')).toBe(1)
  })

  it('tolerates the formatting a human actually types', () => {
    expect(dollarsToCents(' $1,234.56 ')).toBe(123456)
  })

  it('rounds negatives away from zero so a credit is not understated', () => {
    expect(dollarsToCents('-0.125')).toBe(-13)
    expect(dollarsToCents('0.125')).toBe(13)
  })

  it('returns null rather than 0 on unparseable input', () => {
    expect(dollarsToCents('')).toBeNull()
    expect(dollarsToCents('twelve')).toBeNull()
    expect(dollarsToCents('1.2.3')).toBeNull()
  })

  // The reason this module exists: 0.1 + 0.2 !== 0.3 must never reach an invoice.
  it('keeps float error out of summed amounts', () => {
    const total = dollarsToCents('0.1')! + dollarsToCents('0.2')!
    expect(total).toBe(30)
    expect(centsToDollarString(total)).toBe('0.30')
  })
})

describe('centsToDollarString', () => {
  it('always renders two decimal places', () => {
    expect(centsToDollarString(6250)).toBe('62.50')
    expect(centsToDollarString(6200)).toBe('62.00')
    expect(centsToDollarString(5)).toBe('0.05')
    expect(centsToDollarString(0)).toBe('0.00')
  })

  it('renders credits with a leading minus', () => {
    expect(centsToDollarString(-6250)).toBe('-62.50')
  })
})

describe('numeric round-trip', () => {
  it('survives storage in a Postgres numeric column', () => {
    const stored = centsToNumericString(123456)
    expect(stored).toBe('1234.56')
    expect(numericStringToCents(stored)).toBe(123456)
  })
})

describe('isCents', () => {
  it('rejects fractional cents', () => {
    expect(isCents(6250)).toBe(true)
    expect(isCents(62.5)).toBe(false)
  })
})
