import { describe, expect, it } from 'vitest'
import { err, ok, type Result } from './result'

describe('Result', () => {
  it('narrows to the success branch on ok', () => {
    const result: Result<number> = ok(42)
    if (!result.ok) throw new Error('expected ok')
    expect(result.data).toBe(42)
  })

  it('carries an AppError with optional field errors on failure', () => {
    const result: Result<number> = err({
      code: 'VALIDATION_FAILED',
      message: 'Check the highlighted fields.',
      fields: { acreage: 'Must be greater than zero' },
    })
    if (result.ok) throw new Error('expected failure')
    expect(result.error.code).toBe('VALIDATION_FAILED')
    expect(result.error.fields?.acreage).toBe('Must be greater than zero')
  })
})
