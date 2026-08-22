import { afterEach, describe, expect, it } from 'vitest'

import { isDemoMode } from './demo-mode'

const original = process.env.NEXT_PUBLIC_DEMO_MODE

afterEach(() => {
  if (original === undefined) delete process.env.NEXT_PUBLIC_DEMO_MODE
  else process.env.NEXT_PUBLIC_DEMO_MODE = original
})

describe('isDemoMode', () => {
  it('is off when unset, so the owner\'s deployment shows no demo banner by default', () => {
    delete process.env.NEXT_PUBLIC_DEMO_MODE
    expect(isDemoMode()).toBe(false)
  })

  it('is on only for the exact string "true"', () => {
    process.env.NEXT_PUBLIC_DEMO_MODE = 'true'
    expect(isDemoMode()).toBe(true)
  })

  it.each(['1', 'yes', 'TRUE', '', 'false'])('is off for %o', (value) => {
    // Fails closed on anything ambiguous: a banner claiming "this is a demo" on the owner's real
    // deployment would teach them their real writes are temporary, which is the dangerous direction.
    process.env.NEXT_PUBLIC_DEMO_MODE = value
    expect(isDemoMode()).toBe(false)
  })
})
