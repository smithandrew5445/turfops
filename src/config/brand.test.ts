import { describe, expect, it } from 'vitest'
import { brand } from './brand'

// ADR-0004: assertions reference brand.name, never the literal — otherwise renaming the
// product breaks the test suite, which is exactly the coupling this ADR removes.
describe('brand', () => {
  it('provides a non-empty display name', () => {
    expect(brand.name.length).toBeGreaterThan(0)
  })

  it('provides a support email', () => {
    expect(brand.supportEmail).toContain('@')
  })
})
