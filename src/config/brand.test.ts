import { describe, expect, it } from 'vitest'
import { brand } from './brand'

// ADR-0004: assertions reference brand.name, never the literal — otherwise renaming the
// product breaks the test suite, which is exactly the coupling this ADR removes.
describe('brand', () => {
  it('provides a non-empty display name', () => {
    expect(brand.name.length).toBeGreaterThan(0)
  })

  it('provides a support email', () => {
    expect(brand.supportEmail).toMatch(/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i)
  })

  it('does not ship a placeholder support email (TURF-075)', () => {
    // RFC 2606 reserved domains reach nobody. A legal page whose contact goes nowhere tells the
    // reader nobody is answering.
    expect(brand.supportEmail).not.toMatch(/@(?:[a-z0-9-]+\.)*(?:example\.(?:com|net|org)|[a-z0-9-]+\.example)$/i)
  })

  it('is not a personal inbox, so the destination can change without a code change', () => {
    expect(brand.supportEmail).not.toMatch(/@(?:gmail|googlemail|outlook|hotmail|yahoo|icloud|me)\./i)
  })
})
