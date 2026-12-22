import { expect, it } from 'vitest'

import { EMPLOYMENT_TYPES as offered } from '@/components/office/crews-roster-view-model'

import { EMPLOYMENT_TYPES as accepted } from './crew-people'

it('the roster form offers exactly the employment types the database accepts', () => {
  expect(offered).toEqual(accepted)
})
