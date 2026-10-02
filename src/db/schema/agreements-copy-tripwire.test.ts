import { describe, expect, it } from 'vitest'

import * as schema from '@/db/schema'

// A TRIPWIRE, NOT A BEHAVIOUR TEST (TURF-067).
//
// Several strings tell the operator that recurring agreements do not exist yet. They are true
// today, and they become false the moment an `agreements` table lands. No test can connect a
// sentence to the capability it describes, but this one can fail at exactly that moment, so the
// copy is revisited when it becomes revisable instead of staying wrong in the other direction.
//
// WHEN THIS FAILS, rewrite each of these and then delete this test:
//   - src/app/(office)/properties/[id]/page.tsx — `AgreementBadges` empty state
//   - src/app/(office)/properties/[id]/visits/new/page.tsx — "Recurring service is not set up yet"
//   - src/components/office/customer-properties-panel.tsx — "there is no agreements table"
//   - src/db/queries/properties.ts — `agreements: []` hardcoded in getPropertyRecord
//   - src/app/(public)/page.tsx — "Not built: no recurring agreements yet"

function schemaTableNames(): string[] {
  const NAME = Symbol.for('drizzle:Name')
  const names: string[] = []
  for (const value of Object.values<unknown>(schema)) {
    if (value === null || typeof value !== 'object' || !(NAME in value)) continue
    const name = (value as { [NAME]?: unknown })[NAME]
    if (typeof name === 'string') names.push(name)
  }
  return names
}

describe('the "agreements are not built" copy', () => {
  it('can see the schema at all, so the check below cannot pass vacuously', () => {
    expect(schemaTableNames()).toContain('visits')
  })

  it('is still true: there is no agreements table', () => {
    expect(schemaTableNames().filter((name) => name.includes('agreement'))).toEqual([])
  })
})
