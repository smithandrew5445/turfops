import { createHmac, timingSafeEqual } from 'node:crypto'

import { requireAuthSecret } from '@/auth/config'

// The link under every sales email. Signed, so nobody can switch off somebody else's emails by guessing.

const normalize = (email: string) => email.trim().toLowerCase()

export function optOutToken(email: string): string {
  return createHmac('sha256', requireAuthSecret()).update(`opt-out:${normalize(email)}`).digest('base64url')
}

export function isOptOutToken(email: string, token: string): boolean {
  const expected = Buffer.from(optOutToken(email))
  const provided = Buffer.from(token)
  return expected.length === provided.length && timingSafeEqual(expected, provided)
}

export function optOutUrl(baseUrl: string, email: string): string {
  return `${baseUrl}/stop?${new URLSearchParams({ email: normalize(email), key: optOutToken(email) })}`
}
