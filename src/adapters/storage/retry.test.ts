import { describe, expect, it, vi } from 'vitest'

import { err, ok, type Result } from '@/lib/result'

import { retryUnavailable, withStorageRetry } from './retry'
import { STORAGE_ERROR_CODES } from './types'

const unavailable = err<boolean>({ code: STORAGE_ERROR_CODES.unavailable, message: 'Storage is unavailable.' })
const notFound = err<boolean>({ code: STORAGE_ERROR_CODES.notFound, message: 'No such object.' })
const noSleep = { sleep: async () => {} }

function sequence(...results: Result<boolean>[]) {
  return vi.fn(async () => results.shift() ?? ok(true))
}

describe('retryUnavailable', () => {
  it('rides out one unavailable answer, the 2026-12-21 R2 500', async () => {
    const operation = sequence(unavailable, ok(true))
    expect(await retryUnavailable(operation, noSleep)).toEqual(ok(true))
    expect(operation).toHaveBeenCalledTimes(2)
  })

  it('does not retry a success', async () => {
    const operation = sequence(ok(false))
    await retryUnavailable(operation, noSleep)
    expect(operation).toHaveBeenCalledTimes(1)
  })

  it('does not retry an answer that asking again cannot change', async () => {
    const operation = sequence(notFound, ok(true))
    expect(await retryUnavailable(operation, noSleep)).toEqual(notFound)
    expect(operation).toHaveBeenCalledTimes(1)
  })

  it('stops after the attempt limit and returns the last failure', async () => {
    const operation = sequence(unavailable, unavailable, unavailable, ok(true))
    expect(await retryUnavailable(operation, noSleep)).toEqual(unavailable)
    expect(operation).toHaveBeenCalledTimes(3)
  })

  it('waits longer before each retry', async () => {
    const sleep = vi.fn(async (_ms: number) => {})
    await retryUnavailable(sequence(unavailable, unavailable, unavailable), { sleep, delayMs: 100 })
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([100, 200])
  })
})

describe('withStorageRetry', () => {
  it('retries each operation it wraps', async () => {
    const exists = sequence(unavailable, ok(true))
    const store = withStorageRetry(
      {
        put: vi.fn(),
        get: vi.fn(),
        getSignedUrl: vi.fn(),
        delete: vi.fn(),
        exists,
        list: vi.fn(),
      },
      noSleep,
    )
    expect(await store.exists('visits/a.jpg')).toEqual(ok(true))
    expect(exists).toHaveBeenCalledWith('visits/a.jpg')
    expect(exists).toHaveBeenCalledTimes(2)
  })
})
