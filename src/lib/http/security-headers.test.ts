import { describe, expect, it } from 'vitest'

import { STATIC_SECURITY_HEADERS, buildContentSecurityPolicy, storageOrigin } from './security-headers'

/** Parse a policy back into directive → sources, so assertions do not depend on ordering. */
function directives(policy: string): Map<string, string[]> {
  return new Map(
    policy.split(';').map((part) => {
      const [name, ...sources] = part.trim().split(/\s+/)
      return [name ?? '', sources]
    }),
  )
}

const production = { storageEndpoint: 'https://acct123.r2.cloudflarestorage.com', isDevelopment: false, isHttps: true }

describe('storageOrigin', () => {
  it('reduces a configured endpoint to its origin, dropping path and trailing slash', () => {
    expect(storageOrigin('https://acct123.r2.cloudflarestorage.com/')).toBe('https://acct123.r2.cloudflarestorage.com')
    expect(storageOrigin('http://localhost:9000/some/path')).toBe('http://localhost:9000')
  })

  it('returns null for unset, blank, malformed or non-http endpoints instead of throwing', () => {
    expect(storageOrigin(undefined)).toBeNull()
    expect(storageOrigin('   ')).toBeNull()
    expect(storageOrigin('not a url')).toBeNull()
    expect(storageOrigin('javascript:alert(1)')).toBeNull()
  })
})

describe('buildContentSecurityPolicy', () => {
  it('lets presigned photos load from the object store origin and nowhere else foreign', () => {
    const csp = directives(buildContentSecurityPolicy(production))
    expect(csp.get('img-src')).toEqual(["'self'", 'blob:', 'data:', 'https://acct123.r2.cloudflarestorage.com'])
    expect(csp.get('connect-src')).toEqual(["'self'"])
  })

  it('omits the store from img-src when storage is not configured, rather than allowing everything', () => {
    const csp = directives(buildContentSecurityPolicy({ ...production, storageEndpoint: undefined }))
    expect(csp.get('img-src')).toEqual(["'self'", 'blob:', 'data:'])
  })

  it('forbids framing, plugins, base hijacking and off-site form posts', () => {
    const csp = directives(buildContentSecurityPolicy(production))
    expect(csp.get('frame-ancestors')).toEqual(["'none'"])
    expect(csp.get('object-src')).toEqual(["'none'"])
    expect(csp.get('base-uri')).toEqual(["'self'"])
    expect(csp.get('form-action')).toEqual(["'self'"])
  })

  it('never allows eval outside development', () => {
    expect(directives(buildContentSecurityPolicy(production)).get('script-src')).not.toContain("'unsafe-eval'")
    expect(
      directives(buildContentSecurityPolicy({ ...production, isDevelopment: true })).get('script-src'),
    ).toContain("'unsafe-eval'")
  })

  it('asks for https upgrades only on an https request, so plain-http localhost keeps working', () => {
    expect(directives(buildContentSecurityPolicy(production)).has('upgrade-insecure-requests')).toBe(true)
    expect(
      directives(buildContentSecurityPolicy({ ...production, isHttps: false })).has('upgrade-insecure-requests'),
    ).toBe(false)
  })

  it('cannot be widened by an endpoint carrying policy syntax', () => {
    const policy = buildContentSecurityPolicy({ ...production, storageEndpoint: "https://a.example; script-src *" })
    expect(directives(policy).get('script-src')).toEqual(["'self'", "'unsafe-inline'"])
  })
})

describe('STATIC_SECURITY_HEADERS', () => {
  it('turns off geolocation until geofencing deliberately turns it on', () => {
    const policy = STATIC_SECURITY_HEADERS.find((h) => h.key === 'Permissions-Policy')?.value
    expect(policy).toContain('geolocation=()')
  })

  it('denies framing and MIME sniffing', () => {
    const byKey = new Map(STATIC_SECURITY_HEADERS.map((h) => [h.key, h.value]))
    expect(byKey.get('X-Frame-Options')).toBe('DENY')
    expect(byKey.get('X-Content-Type-Options')).toBe('nosniff')
  })
})
