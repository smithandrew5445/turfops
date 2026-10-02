import { afterEach, describe, expect, it, vi } from 'vitest'

import { PUBLIC_PAGES } from '@/config/site'
import robots from './robots'
import sitemap from './sitemap'

// robots.txt and sitemap.xml (TURF-074). The failure worth catching is not a typo in a path but a
// SHAPE error: an `Allow: /` that ties the `Disallow: /` and opens every office screen to crawlers,
// or absolute URLs built from the wrong origin.
afterEach(() => {
  vi.unstubAllEnvs()
})

/** robots() returns one rule object here; the type allows an array, so narrow once. */
function onlyRule() {
  const { rules } = robots()
  const rule = Array.isArray(rules) ? rules[0] : rules
  if (rule === undefined) throw new Error('robots() returned no rules')
  return rule
}

describe('robots', () => {
  it('disallows everything and allows only the public pages', () => {
    const rule = onlyRule()
    expect(rule.disallow).toBe('/')
    expect(rule.allow).toEqual(['/$', '/faq', '/privacy', '/terms'])
  })

  // A bare '/' is as long as the Disallow, so crawlers would resolve the tie as Allow — for the
  // whole site. '/$' allows the home page only.
  it('never allows the bare root prefix', () => {
    expect(onlyRule().allow).not.toContain('/')
  })

  it('points at the sitemap on the configured origin', () => {
    vi.stubEnv('AUTH_URL', 'https://demo.example.org/api/auth')
    expect(robots().sitemap).toBe('https://demo.example.org/sitemap.xml')
  })
})

describe('sitemap', () => {
  it('lists exactly the public pages, absolute, on the configured origin', () => {
    vi.stubEnv('AUTH_URL', 'https://demo.example.org')
    expect(sitemap().map((e) => e.url)).toEqual([
      'https://demo.example.org/',
      'https://demo.example.org/faq',
      'https://demo.example.org/privacy',
      'https://demo.example.org/terms',
    ])
  })

  it('falls back to localhost when AUTH_URL is unset, rather than failing the build', () => {
    vi.stubEnv('AUTH_URL', '')
    expect(sitemap()[0]?.url).toBe('http://localhost:3000/')
  })

  it('has one entry per public page', () => {
    expect(sitemap()).toHaveLength(PUBLIC_PAGES.length)
  })
})
